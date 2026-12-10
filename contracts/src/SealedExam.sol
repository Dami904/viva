// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// Minimal ERC-20 surface. On Arc, USDC's ERC-20 interface uses 6 decimals.
interface IERC20 {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

/// @title SealedExam
/// @notice A USDC-prize exam scored by this contract.
///
/// A sponsor funds the prize and names a panel of setters. Each setter writes one section and seals a hash of
/// its answer key, with a bond, before anyone enters. Entrants seal a hash of their answers before any key is
/// opened. Keys are opened first, then answers, and every answer is scored here.
///
/// No single setter knows more than their own section. A setter who doesn't open their key loses their bond
/// to the winners and their section scores 0 for everyone.
///
/// @dev No owner, no admin, no upgrade path, no pause. Payments are pulled by each party, because a USDC
/// transfer to a blocklisted address reverts on Arc and must not freeze anyone else's share.
contract SealedExam {
    uint256 public constant MAX_SECTIONS = 8;
    uint256 public constant MAX_QUESTIONS = 64;
    uint256 public constant MAX_ALTERNATIVES = 4;
    uint256 public constant MAX_ANSWER_BYTES = 32;
    uint256 public constant MAX_BLOB_ID_BYTES = 128;
    /// The longest any one phase may last, and how far ahead the assemble deadline may be set. Without a cap a
    /// far-future deadline would keep sealed bonds and the prize from ever being cancelled back out.
    uint256 public constant MAX_PHASE_SECONDS = 180 days;
    /// Numeric answers are fixed-point with 9 decimals.
    uint256 public constant NUMERIC_SCALE = 1e9;
    uint256 public constant MAX_NUMERIC = 1e27; // 18 integer digits at 9 decimals

    uint8 public constant KIND_EXACT = 1;
    uint8 public constant KIND_NUMERIC = 2;

    IERC20 public immutable usdc;
    uint256 public roundCount;

    struct Round {
        address sponsor;
        uint8 sectionCount;
        uint8 sealedSections;
        uint8 revealedSections;
        uint16 questionCount;
        uint16 bestScore;
        bool cancelled;
        bool finalized;
        bool sponsorClaimed;
        uint32 entrants;
        uint32 revealed;
        uint32 winners;
        uint64 assembleDeadline; // every setter must seal before this, or the round can be cancelled
        uint32 commitDuration;
        uint32 keyDuration;
        uint32 revealDuration;
        uint64 commitDeadline; // 0 until the last section is sealed
        uint64 keyDeadline;
        uint64 revealDeadline;
        uint256 prize;
        uint256 stake;
        uint256 bond;
    }

    struct Section {
        address setter;
        uint16 questionCount;
        uint16 offset; // index of this section's first question in the answer sheet
        bool isSealed;
        bool keyRevealed;
        bool bondClaimed;
        bytes32 keySeal;
        bytes32 questionsHash;
        bytes32 reasonsHash;
        string questionsBlobId;
        string reasonsBlobId;
    }

    /// One question's answer rule.
    /// EXACT: `accept` holds 1 to 4 canonical strings. NUMERIC: |answer - value| <= tolerance, 9 decimals.
    struct KeyItem {
        uint8 kind;
        string[] accept;
        int256 value;
        uint256 tolerance;
    }

    struct Entry {
        bytes32 commitment;
        bytes32 transcriptHash;
        uint16 score;
        bool revealed;
        bool claimed;
        string transcriptBlobId;
    }

    struct Rule {
        uint8 kind; // 0 until the section's key is opened
        int256 value;
        uint256 tolerance;
    }

    mapping(uint256 => Round) private _rounds;
    mapping(uint256 => Section[]) private _sections;
    mapping(uint256 => mapping(address => uint256)) private _sectionOf; // section index + 1
    mapping(uint256 => mapping(address => Entry)) private _entries;
    mapping(uint256 => mapping(uint256 => Rule)) private _rules;
    /// round => question index => keccak256(accepted answer) => accepted
    mapping(uint256 => mapping(uint256 => mapping(bytes32 => bool))) private _accepted;

    event RoundCreated(
        uint256 indexed roundId,
        address indexed sponsor,
        uint256 prize,
        uint256 stake,
        uint256 bond,
        address[] setters,
        uint16[] questionCounts,
        uint64 assembleDeadline,
        uint32 commitDuration,
        uint32 keyDuration,
        uint32 revealDuration
    );
    event SectionSealed(
        uint256 indexed roundId,
        uint256 indexed section,
        address indexed setter,
        bytes32 keySeal,
        bytes32 questionsHash,
        bytes32 reasonsHash,
        string questionsBlobId
    );
    event RoundOpened(uint256 indexed roundId, uint64 commitDeadline, uint64 keyDeadline, uint64 revealDeadline);
    event RoundCancelled(uint256 indexed roundId);
    event Committed(uint256 indexed roundId, address indexed entrant, bytes32 commitment);
    event KeyRevealed(
        uint256 indexed roundId, uint256 indexed section, bytes32 keySalt, KeyItem[] key, string reasonsBlobId
    );
    event Revealed(
        uint256 indexed roundId,
        address indexed entrant,
        bytes32 salt,
        string[] answers,
        bytes32 transcriptHash,
        string transcriptBlobId,
        uint16 score
    );
    event Finalized(
        uint256 indexed roundId, uint8 revealedSections, uint16 bestScore, uint32 winners, uint32 revealed
    );
    event Claimed(uint256 indexed roundId, address indexed account, uint256 amount);

    error BadParams();
    error NoSuchRound();
    error WrongPhase();
    error NotSetter();
    error PanelCannotEnter();
    error AlreadyCommitted();
    error NotCommitted();
    error AlreadyRevealed();
    error KeySealMismatch();
    error CommitmentMismatch();
    error NotCanonical();
    error NothingToClaim();
    error TransferFailed();

    constructor(IERC20 usdc_) {
        // An address with no code would "transfer" nothing: a call to it succeeds with empty return data.
        if (address(usdc_).code.length == 0) revert BadParams();
        usdc = usdc_;
    }

    // ───────────────────────── sponsor and panel ─────────────────────────

    /// Fund a round and name its panel. Section i has `questionCounts[i]` questions and is written by
    /// `setters[i]`. The sponsor may be a setter. Each setter posts `bond` when sealing.
    function createRound(
        uint256 prize,
        uint256 stake,
        uint256 bond,
        address[] calldata setters,
        uint16[] calldata questionCounts,
        uint64 assembleDeadline,
        uint32 commitDuration,
        uint32 keyDuration,
        uint32 revealDuration
    ) external returns (uint256 roundId) {
        uint256 n = setters.length;
        if (
            prize == 0 || stake == 0 || n == 0 || n > MAX_SECTIONS || questionCounts.length != n
                || assembleDeadline <= block.timestamp || commitDuration == 0 || keyDuration == 0
                || revealDuration == 0 || assembleDeadline > block.timestamp + MAX_PHASE_SECONDS
                || commitDuration > MAX_PHASE_SECONDS || keyDuration > MAX_PHASE_SECONDS
                || revealDuration > MAX_PHASE_SECONDS
        ) revert BadParams();

        roundId = ++roundCount;
        uint256 total;
        for (uint256 i = 0; i < n; i++) {
            address s = setters[i];
            uint16 c = questionCounts[i];
            if (s == address(0) || c == 0 || _sectionOf[roundId][s] != 0) revert BadParams();
            _sectionOf[roundId][s] = i + 1;
            Section storage sec = _sections[roundId].push();
            sec.setter = s;
            sec.questionCount = c;
            sec.offset = uint16(total);
            total += c;
        }
        if (total > MAX_QUESTIONS) revert BadParams();

        Round storage r = _rounds[roundId];
        r.sponsor = msg.sender;
        r.sectionCount = uint8(n);
        r.questionCount = uint16(total);
        r.assembleDeadline = assembleDeadline;
        r.commitDuration = commitDuration;
        r.keyDuration = keyDuration;
        r.revealDuration = revealDuration;
        r.prize = prize;
        r.stake = stake;
        r.bond = bond;

        emit RoundCreated(
            roundId,
            msg.sender,
            prize,
            stake,
            bond,
            setters,
            questionCounts,
            assembleDeadline,
            commitDuration,
            keyDuration,
            revealDuration
        );
        _pull(msg.sender, prize);
    }

    /// A setter seals their section and posts the bond. Entries open when the last section is sealed.
    function sealSection(
        uint256 roundId,
        uint256 section,
        bytes32 keySeal,
        bytes32 questionsHash,
        string calldata questionsBlobId,
        bytes32 reasonsHash
    ) external {
        Round storage r = _round(roundId);
        Section storage sec = _section(roundId, section);
        if (msg.sender != sec.setter) revert NotSetter();
        if (sec.isSealed || r.cancelled || block.timestamp >= r.assembleDeadline) revert WrongPhase();
        if (
            keySeal == bytes32(0) || questionsHash == bytes32(0) || bytes(questionsBlobId).length == 0
                || bytes(questionsBlobId).length > MAX_BLOB_ID_BYTES
        ) revert BadParams();

        sec.isSealed = true;
        sec.keySeal = keySeal;
        sec.questionsHash = questionsHash;
        sec.reasonsHash = reasonsHash;
        sec.questionsBlobId = questionsBlobId;
        r.sealedSections += 1;
        emit SectionSealed(roundId, section, msg.sender, keySeal, questionsHash, reasonsHash, questionsBlobId);

        if (r.sealedSections == r.sectionCount) {
            r.commitDeadline = uint64(block.timestamp) + r.commitDuration;
            r.keyDeadline = r.commitDeadline + r.keyDuration;
            r.revealDeadline = r.keyDeadline + r.revealDuration;
            emit RoundOpened(roundId, r.commitDeadline, r.keyDeadline, r.revealDeadline);
        }
        if (r.bond != 0) _pull(msg.sender, r.bond);
    }

    /// Anyone may cancel a round whose panel didn't all seal in time. Everything paid in is refunded.
    function cancel(uint256 roundId) external {
        Round storage r = _round(roundId);
        if (r.cancelled || r.commitDeadline != 0 || block.timestamp < r.assembleDeadline) revert WrongPhase();
        r.cancelled = true;
        emit RoundCancelled(roundId);
    }

    /// Open one section's answer key. Only between the commit deadline and the key deadline, so entries are
    /// closed and no answer has been opened.
    function revealKey(
        uint256 roundId,
        uint256 section,
        bytes32 keySalt,
        KeyItem[] calldata key,
        string calldata reasonsBlobId
    ) external {
        Round storage r = _round(roundId);
        Section storage sec = _section(roundId, section);
        if (msg.sender != sec.setter) revert NotSetter();
        if (
            r.commitDeadline == 0 || sec.keyRevealed || block.timestamp < r.commitDeadline
                || block.timestamp >= r.keyDeadline
        ) revert WrongPhase();
        if (key.length != sec.questionCount || bytes(reasonsBlobId).length > MAX_BLOB_ID_BYTES) revert BadParams();
        if (keySealOf(roundId, section, sec.setter, keySalt, key) != sec.keySeal) revert KeySealMismatch();

        for (uint256 i = 0; i < key.length; i++) {
            uint256 q = uint256(sec.offset) + i;
            KeyItem calldata item = key[i];
            if (item.kind == KIND_EXACT) {
                uint256 alts = item.accept.length;
                if (alts == 0 || alts > MAX_ALTERNATIVES || item.value != 0 || item.tolerance != 0) {
                    revert BadParams();
                }
                for (uint256 j = 0; j < alts; j++) {
                    bytes calldata a = bytes(item.accept[j]);
                    if (a.length == 0 || !_canonical(a)) revert NotCanonical();
                    _accepted[roundId][q][keccak256(a)] = true;
                }
                _rules[roundId][q].kind = KIND_EXACT;
            } else if (item.kind == KIND_NUMERIC) {
                if (
                    item.accept.length != 0 || item.tolerance > MAX_NUMERIC || item.value > int256(MAX_NUMERIC)
                        || item.value < -int256(MAX_NUMERIC)
                ) revert BadParams();
                _rules[roundId][q] = Rule(KIND_NUMERIC, item.value, item.tolerance);
            } else {
                revert BadParams();
            }
        }
        sec.keyRevealed = true;
        sec.reasonsBlobId = reasonsBlobId;
        r.revealedSections += 1;
        emit KeyRevealed(roundId, section, keySalt, key, reasonsBlobId);
    }

    // ───────────────────────────── entrants ──────────────────────────────

    function commit(uint256 roundId, bytes32 commitment) external {
        Round storage r = _round(roundId);
        if (r.commitDeadline == 0 || block.timestamp >= r.commitDeadline) revert WrongPhase();
        if (msg.sender == r.sponsor || _sectionOf[roundId][msg.sender] != 0) revert PanelCannotEnter();
        if (commitment == bytes32(0)) revert BadParams();
        Entry storage e = _entries[roundId][msg.sender];
        if (e.commitment != bytes32(0)) revert AlreadyCommitted();

        e.commitment = commitment;
        r.entrants += 1;
        emit Committed(roundId, msg.sender, commitment);
        _pull(msg.sender, r.stake);
    }

    /// Open an entry once keys are closed. One answer per question, sections in order. An empty string is
    /// "no answer". Questions in a section whose key was never opened score 0 for everyone.
    function reveal(
        uint256 roundId,
        bytes32 salt,
        string[] calldata answers,
        bytes32 transcriptHash,
        string calldata transcriptBlobId
    ) external {
        Round storage r = _round(roundId);
        if (r.revealedSections == 0 || !_keysClosed(r) || block.timestamp >= r.revealDeadline) revert WrongPhase();
        Entry storage e = _entries[roundId][msg.sender];
        if (e.commitment == bytes32(0)) revert NotCommitted();
        if (e.revealed) revert AlreadyRevealed();
        if (answers.length != r.questionCount || bytes(transcriptBlobId).length > MAX_BLOB_ID_BYTES) {
            revert BadParams();
        }
        if (commitmentOf(roundId, msg.sender, salt, answers, transcriptHash) != e.commitment) {
            revert CommitmentMismatch();
        }

        uint16 score;
        for (uint256 i = 0; i < answers.length; i++) {
            bytes calldata a = bytes(answers[i]);
            if (!_canonical(a)) revert NotCanonical();
            if (_correct(roundId, i, a)) score += 1;
        }

        if (r.revealed == 0 || score > r.bestScore) {
            r.bestScore = score;
            r.winners = 1;
        } else if (score == r.bestScore) {
            r.winners += 1;
        }
        r.revealed += 1;
        e.revealed = true;
        e.score = score;
        e.transcriptHash = transcriptHash;
        e.transcriptBlobId = transcriptBlobId;
        emit Revealed(roundId, msg.sender, salt, answers, transcriptHash, transcriptBlobId, score);
    }

    // ───────────────────────────── settlement ────────────────────────────

    function finalize(uint256 roundId) external {
        Round storage r = _round(roundId);
        if (r.finalized || !_canFinalize(r)) revert WrongPhase();
        r.finalized = true;
        emit Finalized(roundId, r.revealedSections, r.bestScore, r.winners, r.revealed);
    }

    /// Withdraw everything owed to the caller in this round, across every role they hold.
    function claim(uint256 roundId) external returns (uint256 amount) {
        Round storage r = _round(roundId);
        if (!r.finalized && !r.cancelled) revert WrongPhase();
        (uint256 asSponsor, uint256 asSetter, uint256 asEntrant) = _owed(roundId, r, msg.sender);
        amount = asSponsor + asSetter + asEntrant;
        if (amount == 0) revert NothingToClaim();
        if (asSponsor != 0) r.sponsorClaimed = true;
        if (asSetter != 0) _sections[roundId][_sectionOf[roundId][msg.sender] - 1].bondClaimed = true;
        if (asEntrant != 0) _entries[roundId][msg.sender].claimed = true;
        emit Claimed(roundId, msg.sender, amount);
        _push(msg.sender, amount);
    }

    // ─────────────────────────────── views ───────────────────────────────

    function getRound(uint256 roundId) external view returns (Round memory) {
        return _round(roundId);
    }

    function getSections(uint256 roundId) external view returns (Section[] memory) {
        _round(roundId);
        return _sections[roundId];
    }

    function getEntry(uint256 roundId, address entrant) external view returns (Entry memory) {
        return _entries[roundId][entrant];
    }

    function canFinalize(uint256 roundId) external view returns (bool) {
        Round storage r = _round(roundId);
        return !r.finalized && _canFinalize(r);
    }

    /// What `account` could claim now. 0 until the round is finalised or cancelled.
    function claimable(uint256 roundId, address account) external view returns (uint256) {
        Round storage r = _round(roundId);
        if (!r.finalized && !r.cancelled) return 0;
        (uint256 a, uint256 b, uint256 c) = _owed(roundId, r, account);
        return a + b + c;
    }

    function keySealOf(uint256 roundId, uint256 section, address setter, bytes32 keySalt, KeyItem[] calldata key)
        public
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(block.chainid, address(this), roundId, section, setter, keySalt, keccak256(abi.encode(key)))
        );
    }

    function commitmentOf(
        uint256 roundId,
        address entrant,
        bytes32 salt,
        string[] calldata answers,
        bytes32 transcriptHash
    ) public view returns (bytes32) {
        return keccak256(
            abi.encode(
                block.chainid, address(this), roundId, entrant, salt, keccak256(abi.encode(answers)), transcriptHash
            )
        );
    }

    /// True for 0 to 32 bytes drawn from a-z, 0-9, '.' and '-'.
    function isCanonical(string calldata answer) external pure returns (bool) {
        return _canonical(bytes(answer));
    }

    /// Parse a canonical decimal ("-12", "3.5", "0.000000001") to 9-decimal fixed point.
    function parseNumber(string calldata answer) external pure returns (bool ok, int256 value) {
        return _parse(bytes(answer));
    }

    // ───────────────────────────── internals ─────────────────────────────

    function _round(uint256 roundId) private view returns (Round storage r) {
        r = _rounds[roundId];
        if (r.sponsor == address(0)) revert NoSuchRound();
    }

    function _section(uint256 roundId, uint256 section) private view returns (Section storage) {
        if (section >= _sections[roundId].length) revert BadParams();
        return _sections[roundId][section];
    }

    /// No further key can be opened: every section is open, or the key deadline has passed.
    function _keysClosed(Round storage r) private view returns (bool) {
        return r.revealedSections == r.sectionCount || block.timestamp >= r.keyDeadline;
    }

    function _canFinalize(Round storage r) private view returns (bool) {
        if (r.cancelled || r.commitDeadline == 0) return false;
        if (r.revealedSections == 0) return block.timestamp >= r.keyDeadline;
        return _keysClosed(r) && (block.timestamp >= r.revealDeadline || r.revealed == r.entrants);
    }

    function _correct(uint256 roundId, uint256 q, bytes calldata a) private view returns (bool) {
        if (a.length == 0) return false;
        Rule storage rule = _rules[roundId][q];
        if (rule.kind == KIND_EXACT) return _accepted[roundId][q][keccak256(a)];
        if (rule.kind == KIND_NUMERIC) {
            (bool ok, int256 v) = _parse(a);
            if (!ok) return false;
            int256 d = v - rule.value;
            return uint256(d < 0 ? -d : d) <= rule.tolerance;
        }
        return false;
    }

    function _owed(uint256 roundId, Round storage r, address account)
        private
        view
        returns (uint256 asSponsor, uint256 asSetter, uint256 asEntrant)
    {
        bool isSponsor = account == r.sponsor && !r.sponsorClaimed;
        uint256 sIdx = _sectionOf[roundId][account];
        Section storage sec;
        bool isSetter;
        if (sIdx != 0) {
            sec = _sections[roundId][sIdx - 1];
            isSetter = sec.isSealed && !sec.bondClaimed;
        } else {
            sec = _sections[roundId][0]; // unused
        }

        // Cancelled, or nobody entered: everyone is refunded.
        if (r.cancelled || r.entrants == 0) {
            if (isSponsor) asSponsor = r.prize;
            if (isSetter) asSetter = r.bond;
            return (asSponsor, asSetter, 0);
        }

        Entry storage e = _entries[roundId][account];
        bool isEntrant = e.commitment != bytes32(0) && !e.claimed;
        uint256 unopenedBonds = r.bond * (r.sectionCount - r.revealedSections);

        // No key at all: the prize and every bond go to the entrants.
        if (r.revealedSections == 0) {
            uint256 pool = r.prize + unopenedBonds;
            if (isSponsor) asSponsor = pool % r.entrants;
            if (isEntrant) asEntrant = r.stake + pool / r.entrants;
            return (asSponsor, 0, asEntrant);
        }

        if (isSetter && sec.keyRevealed) asSetter = r.bond;

        // Keys opened but no entry opened: refunds; unopened setters' bonds go back to the sponsor.
        if (r.revealed == 0) {
            if (isSponsor) asSponsor = r.prize + unopenedBonds;
            if (isEntrant) asEntrant = r.stake;
            return (asSponsor, asSetter, asEntrant);
        }

        // Normal case: top scorers split the prize, forfeited stakes and unopened setters' bonds.
        uint256 pot = r.prize + r.stake * (r.entrants - r.revealed) + unopenedBonds;
        if (isSponsor) asSponsor = pot % r.winners;
        if (isEntrant && e.revealed) {
            asEntrant = r.stake;
            if (e.score == r.bestScore) asEntrant += pot / r.winners;
        }
    }

    function _canonical(bytes calldata a) private pure returns (bool) {
        if (a.length > MAX_ANSWER_BYTES) return false;
        for (uint256 i = 0; i < a.length; i++) {
            bytes1 c = a[i];
            bool ok = (c >= 0x61 && c <= 0x7a) || (c >= 0x30 && c <= 0x39) || c == 0x2e || c == 0x2d;
            if (!ok) return false;
        }
        return true;
    }

    /// "-"? digits{1,18} ("." digits{1,9})?
    function _parse(bytes calldata a) private pure returns (bool, int256) {
        // The longest valid number is 29 bytes. Bail out before accumulating digits, so oversized input from
        // parseNumber returns (false, 0) instead of overflowing. reveal() rejects anything over MAX_ANSWER_BYTES.
        if (a.length > MAX_ANSWER_BYTES) return (false, 0);
        uint256 i;
        bool neg;
        if (a.length != 0 && a[0] == 0x2d) {
            neg = true;
            i = 1;
        }
        uint256 whole;
        uint256 start = i;
        while (i < a.length && a[i] >= 0x30 && a[i] <= 0x39) {
            whole = whole * 10 + (uint8(a[i]) - 48);
            i++;
        }
        uint256 intDigits = i - start;
        if (intDigits == 0 || intDigits > 18) return (false, 0);

        uint256 frac;
        uint256 fracDigits;
        if (i < a.length) {
            if (a[i] != 0x2e) return (false, 0);
            i++;
            while (i < a.length && a[i] >= 0x30 && a[i] <= 0x39) {
                frac = frac * 10 + (uint8(a[i]) - 48);
                i++;
                fracDigits++;
            }
            if (fracDigits == 0 || fracDigits > 9 || i != a.length) return (false, 0);
        }
        uint256 v = whole * NUMERIC_SCALE + frac * 10 ** (9 - fracDigits);
        return (true, neg ? -int256(v) : int256(v));
    }

    function _pull(address from, uint256 amount) private {
        (bool ok, bytes memory ret) =
            address(usdc).call(abi.encodeCall(IERC20.transferFrom, (from, address(this), amount)));
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) revert TransferFailed();
    }

    function _push(address to, uint256 amount) private {
        (bool ok, bytes memory ret) = address(usdc).call(abi.encodeCall(IERC20.transfer, (to, amount)));
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) revert TransferFailed();
    }
}
