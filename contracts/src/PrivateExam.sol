// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Lamport} from "./Lamport.sol";

/// Minimal ERC-20 surface. On Arc, USDC's ERC-20 interface uses 6 decimals.
interface IERC20Min {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

/// @title PrivateExam
/// @notice A USDC-prize exam whose questions, answer key and answers are never published.
///
/// Entrants register with a stake and a post-quantum (ML-KEM-768) public key. Setters then seal a hash of their
/// answer key and publish their questions encrypted to the registered entrants and the scoring committee. Entrants
/// seal a hash of their answers. After the commit deadline, setters and entrants hand their openings to the
/// committee, encrypted to it alone. A majority of the committee signs the scores with one-time Lamport signatures
/// (keccak256 only, so post-quantum); this contract checks them, finds the top score and pays.
///
/// Trust: the committee sees the key and the answers and is trusted, as a majority, to score honestly and keep them
/// private. It cannot move money anywhere the rules don't name: if it never signs, everyone is refunded in full.
///
/// @dev No owner, no admin, no upgrade path, no pause. Payments are pulled by each party.
contract PrivateExam {
    uint256 public constant MAX_SECTIONS = 8;
    uint256 public constant MAX_QUESTIONS = 64;
    uint256 public constant MAX_ENTRANTS = 64;
    uint256 public constant MAX_COMMITTEE = 9;
    uint256 public constant MAX_BLOB_ID_BYTES = 128;
    /// The longest any one phase may last, including the wait until registration closes. Without a cap a
    /// far-future deadline would keep the prize, bonds and stakes from ever being cancelled back out.
    uint256 public constant MAX_PHASE_SECONDS = 180 days;
    uint256 public constant MAX_SUI_ADDRESS_BYTES = 66;
    uint256 public constant MLKEM768_PUBLIC_KEY_BYTES = 1184;
    bytes32 public constant RESULT_TAG = keccak256("viva-private-result-1");

    IERC20Min public immutable usdc;
    uint256 public roundCount;

    struct Round {
        address sponsor;
        uint8 sectionCount;
        uint8 sealedSections;
        uint8 committeeSize;
        uint8 threshold;
        uint16 questionCount;
        uint16 bestScore;
        bool cancelled;
        bool finalized;
        bool sponsorClaimed;
        uint32 registered;
        uint32 committed;
        uint32 opened; // entrants the committee accepted as opened
        uint32 winners;
        uint8 keysOk; // sections the committee accepted as opened
        uint64 registerDeadline;
        uint64 sealDeadline;
        uint64 commitDeadline;
        uint64 openDeadline;
        uint64 resultDeadline;
        uint256 prize;
        uint256 stake;
        uint256 bond;
        uint256 keyOkBits;
        uint256 openedOkBits;
    }

    struct Section {
        address setter;
        uint16 questionCount;
        bool isSealed;
        bool keyPosted;
        bool bondClaimed;
        bytes32 keySeal;
        bytes32 questionsHash; // keccak256 of the plaintext questions file
        bytes32 questionsEnvelopeHash; // keccak256 of the encrypted file on Walrus
        bytes32 keyEnvelopeHash;
        string questionsBlobId;
        string keyBlobId;
    }

    struct Entrant {
        uint32 index; // 1-based registration order; 0 = not registered
        bool openingPosted;
        bool claimed;
        bytes32 publicKeyHash; // keccak256 of the ML-KEM-768 public key in the Registered event
        bytes32 commitment;
        bytes32 openingEnvelopeHash;
        string openingBlobId;
    }

    mapping(uint256 => Round) private _rounds;
    mapping(uint256 => Section[]) private _sections;
    mapping(uint256 => mapping(address => uint256)) private _sectionOf; // section index + 1
    mapping(uint256 => bytes32[]) private _committee; // Lamport key commitments, one-time, this round only
    mapping(uint256 => bytes32[]) private _committeeKem; // keccak256 of each member's ML-KEM-768 public key
    mapping(uint256 => mapping(address => Entrant)) private _entrants;
    mapping(uint256 => address[]) private _entrantList;
    mapping(uint256 => uint16[]) private _scores; // by registration order, set by the result

    event RoundCreated(
        uint256 indexed roundId,
        address indexed sponsor,
        uint256 prize,
        uint256 stake,
        uint256 bond,
        address[] setters,
        uint16[] questionCounts,
        bytes32[] committee,
        uint8 threshold,
        uint64[5] deadlines
    );
    /// The committee's ML-KEM-768 public keys, in member order. Setters and entrants encrypt to these, after
    /// checking each against getCommitteeKemHashes.
    event CommitteeKeys(uint256 indexed roundId, bytes[] keys);
    event Registered(
        uint256 indexed roundId, address indexed entrant, uint32 index, bytes publicKey, string suiAddress
    );
    event SectionSealed(
        uint256 indexed roundId,
        uint256 indexed section,
        address indexed setter,
        bytes32 keySeal,
        bytes32 questionsHash,
        bytes32 questionsEnvelopeHash,
        string questionsBlobId
    );
    event Committed(uint256 indexed roundId, address indexed entrant, bytes32 commitment);
    event KeyPosted(uint256 indexed roundId, uint256 indexed section, bytes32 keyEnvelopeHash, string keyBlobId);
    event OpeningPosted(
        uint256 indexed roundId, address indexed entrant, bytes32 openingEnvelopeHash, string openingBlobId
    );
    event ResultAccepted(
        uint256 indexed roundId,
        bytes32 digest,
        uint16[] scores,
        uint256 keyOkBits,
        uint256 openedOkBits,
        uint8[] signers,
        uint16 bestScore,
        uint32 winners
    );
    event RoundCancelled(uint256 indexed roundId);
    event Claimed(uint256 indexed roundId, address indexed account, uint256 amount);

    error BadParams();
    error NoSuchRound();
    error WrongPhase();
    error NotSetter();
    error PanelCannotEnter();
    error NotRegistered();
    error AlreadyRegistered();
    error AlreadyCommitted();
    error NotCommitted();
    error AlreadyPosted();
    error BadResult();
    error BadSignature();
    error NothingToClaim();
    error TransferFailed();

    constructor(IERC20Min usdc_) {
        if (address(usdc_).code.length == 0) revert BadParams(); // an address with no code would "transfer" nothing
        usdc = usdc_;
    }

    // ───────────────────────────── sponsor ─────────────────────────────

    /// Fund a round. `deadlines` are absolute times, strictly increasing: register, seal, commit, open, result.
    /// `committee` holds one Lamport key commitment per member, made for this round only; `threshold` of them,
    /// a strict majority, must sign the result. `committeeKeys` holds each member's ML-KEM-768 public key, so the
    /// keys everyone encrypts to are fixed on Arc and can't be swapped off-chain.
    function createRound(
        uint256 prize,
        uint256 stake,
        uint256 bond,
        address[] calldata setters,
        uint16[] calldata questionCounts,
        bytes32[] calldata committee,
        bytes[] calldata committeeKeys,
        uint8 threshold,
        uint64[5] calldata deadlines
    ) external returns (uint256 roundId) {
        uint256 n = setters.length;
        uint256 k = committee.length;
        if (
            prize == 0 || stake == 0 || n == 0 || n > MAX_SECTIONS || questionCounts.length != n || k == 0
                || committeeKeys.length != k
                || k > MAX_COMMITTEE || threshold == 0 || threshold > k || 2 * uint256(threshold) <= k
                || deadlines[0] <= block.timestamp || deadlines[0] > block.timestamp + MAX_PHASE_SECONDS
        ) revert BadParams();
        for (uint256 i = 1; i < 5; i++) {
            if (deadlines[i] <= deadlines[i - 1] || deadlines[i] - deadlines[i - 1] > MAX_PHASE_SECONDS) {
                revert BadParams();
            }
        }
        for (uint256 i = 0; i < k; i++) {
            if (committee[i] == bytes32(0) || committeeKeys[i].length != MLKEM768_PUBLIC_KEY_BYTES) revert BadParams();
            for (uint256 j = 0; j < i; j++) {
                if (committee[j] == committee[i]) revert BadParams();
            }
        }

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
            total += c;
        }
        if (total > MAX_QUESTIONS) revert BadParams();

        Round storage r = _rounds[roundId];
        r.sponsor = msg.sender;
        r.sectionCount = uint8(n);
        r.committeeSize = uint8(k);
        r.threshold = threshold;
        r.questionCount = uint16(total);
        r.registerDeadline = deadlines[0];
        r.sealDeadline = deadlines[1];
        r.commitDeadline = deadlines[2];
        r.openDeadline = deadlines[3];
        r.resultDeadline = deadlines[4];
        r.prize = prize;
        r.stake = stake;
        r.bond = bond;
        for (uint256 i = 0; i < k; i++) {
            _committee[roundId].push(committee[i]);
            _committeeKem[roundId].push(keccak256(committeeKeys[i]));
        }

        emit RoundCreated(roundId, msg.sender, prize, stake, bond, setters, questionCounts, committee, threshold, deadlines);
        emit CommitteeKeys(roundId, committeeKeys);
        _pull(msg.sender, prize);
    }

    // ───────────────────────────── entrants ─────────────────────────────

    /// Register to receive the questions. `publicKey` is an ML-KEM-768 public key; `suiAddress` (optional) is
    /// where the outer Walrus/Seal layer is addressed. Pays the stake.
    function register(uint256 roundId, bytes calldata publicKey, string calldata suiAddress) external {
        Round storage r = _round(roundId);
        if (r.cancelled || block.timestamp >= r.registerDeadline) revert WrongPhase();
        if (msg.sender == r.sponsor || _sectionOf[roundId][msg.sender] != 0) revert PanelCannotEnter();
        if (publicKey.length != MLKEM768_PUBLIC_KEY_BYTES || bytes(suiAddress).length > MAX_SUI_ADDRESS_BYTES) {
            revert BadParams();
        }
        Entrant storage e = _entrants[roundId][msg.sender];
        if (e.index != 0) revert AlreadyRegistered();
        if (r.registered >= MAX_ENTRANTS) revert BadParams();

        r.registered += 1;
        e.index = r.registered;
        e.publicKeyHash = keccak256(publicKey);
        _entrantList[roundId].push(msg.sender);
        emit Registered(roundId, msg.sender, e.index, publicKey, suiAddress);
        _pull(msg.sender, r.stake);
    }

    /// Seal answers. Only once every section is sealed, and before the commit deadline.
    function commit(uint256 roundId, bytes32 commitment) external {
        Round storage r = _round(roundId);
        if (r.cancelled || r.sealedSections != r.sectionCount || block.timestamp >= r.commitDeadline) {
            revert WrongPhase();
        }
        Entrant storage e = _entrants[roundId][msg.sender];
        if (e.index == 0) revert NotRegistered();
        if (commitment == bytes32(0)) revert BadParams();
        if (e.commitment != bytes32(0)) revert AlreadyCommitted();
        e.commitment = commitment;
        r.committed += 1;
        emit Committed(roundId, msg.sender, commitment);
    }

    /// After the commit deadline, point the committee at this entry's opening (salt, answers, transcript),
    /// encrypted to the committee alone.
    function postOpening(uint256 roundId, bytes32 envelopeHash, string calldata blobId) external {
        Round storage r = _round(roundId);
        if (!_openWindow(r)) revert WrongPhase();
        Entrant storage e = _entrants[roundId][msg.sender];
        if (e.commitment == bytes32(0)) revert NotCommitted();
        if (e.openingPosted) revert AlreadyPosted();
        if (envelopeHash == bytes32(0) || bytes(blobId).length == 0 || bytes(blobId).length > MAX_BLOB_ID_BYTES) {
            revert BadParams();
        }
        e.openingPosted = true;
        e.openingEnvelopeHash = envelopeHash;
        e.openingBlobId = blobId;
        emit OpeningPosted(roundId, msg.sender, envelopeHash, blobId);
    }

    // ───────────────────────────── setters ─────────────────────────────

    /// After registration closes: seal the key and publish the questions, encrypted to every registered entrant
    /// and the committee. Posts the bond.
    function sealSection(
        uint256 roundId,
        uint256 section,
        bytes32 keySeal,
        bytes32 questionsHash,
        bytes32 questionsEnvelopeHash,
        string calldata questionsBlobId
    ) external {
        Round storage r = _round(roundId);
        Section storage sec = _section(roundId, section);
        if (msg.sender != sec.setter) revert NotSetter();
        if (
            sec.isSealed || r.cancelled || r.registered == 0 || block.timestamp < r.registerDeadline
                || block.timestamp >= r.sealDeadline
        ) revert WrongPhase();
        if (
            keySeal == bytes32(0) || questionsHash == bytes32(0) || questionsEnvelopeHash == bytes32(0)
                || bytes(questionsBlobId).length == 0 || bytes(questionsBlobId).length > MAX_BLOB_ID_BYTES
        ) revert BadParams();
        sec.isSealed = true;
        sec.keySeal = keySeal;
        sec.questionsHash = questionsHash;
        sec.questionsEnvelopeHash = questionsEnvelopeHash;
        sec.questionsBlobId = questionsBlobId;
        r.sealedSections += 1;
        emit SectionSealed(roundId, section, msg.sender, keySeal, questionsHash, questionsEnvelopeHash, questionsBlobId);
        if (r.bond != 0) _pull(msg.sender, r.bond);
    }

    /// After the commit deadline, point the committee at this section's key opening, encrypted to it alone.
    function postKey(uint256 roundId, uint256 section, bytes32 envelopeHash, string calldata blobId) external {
        Round storage r = _round(roundId);
        Section storage sec = _section(roundId, section);
        if (msg.sender != sec.setter) revert NotSetter();
        if (!_openWindow(r)) revert WrongPhase();
        if (sec.keyPosted) revert AlreadyPosted();
        if (envelopeHash == bytes32(0) || bytes(blobId).length == 0 || bytes(blobId).length > MAX_BLOB_ID_BYTES) {
            revert BadParams();
        }
        sec.keyPosted = true;
        sec.keyEnvelopeHash = envelopeHash;
        sec.keyBlobId = blobId;
        emit KeyPosted(roundId, section, envelopeHash, blobId);
    }

    // ───────────────────────────── committee ─────────────────────────────

    /// Anyone may submit the result once the open window has closed, with at least `threshold` distinct
    /// committee signatures over `resultDigest`. `scores` follow registration order. Bit i of `keyOkBits` accepts
    /// section i's key; bit i of `openedOkBits` accepts entrant i (0-based registration order).
    function submitResult(
        uint256 roundId,
        uint16[] calldata scores,
        uint256 keyOkBits,
        uint256 openedOkBits,
        uint8[] calldata signers,
        bytes32[256][] calldata revealed,
        bytes32[256][] calldata other
    ) external {
        Round storage r = _round(roundId);
        if (
            r.cancelled || r.finalized || r.committed == 0 || block.timestamp < r.openDeadline
                || block.timestamp >= r.resultDeadline
        ) revert WrongPhase();
        _checkResult(roundId, r, scores, keyOkBits, openedOkBits);

        bytes32 digest = resultDigest(roundId, scores, keyOkBits, openedOkBits);
        uint256 m = signers.length;
        if (m < r.threshold || revealed.length != m || other.length != m) revert BadSignature();
        uint256 seen;
        for (uint256 i = 0; i < m; i++) {
            uint8 s = signers[i];
            if (s >= r.committeeSize || (seen >> s) & 1 == 1) revert BadSignature();
            seen |= uint256(1) << s;
            if (!Lamport.verify(_committee[roundId][s], digest, revealed[i], other[i])) revert BadSignature();
        }

        uint16 best;
        uint32 winners;
        uint32 opened;
        for (uint256 i = 0; i < scores.length; i++) {
            if ((openedOkBits >> i) & 1 == 0) continue;
            opened += 1;
            if (winners == 0 || scores[i] > best) {
                best = scores[i];
                winners = 1;
            } else if (scores[i] == best) {
                winners += 1;
            }
        }
        // Every score in registration order; unopened entrants' are 0 (checked above).
        for (uint256 i = 0; i < scores.length; i++) {
            _scores[roundId].push(scores[i]);
        }
        r.finalized = true;
        r.bestScore = best;
        r.winners = winners;
        r.opened = opened;
        r.keyOkBits = keyOkBits;
        r.openedOkBits = openedOkBits;
        r.keysOk = uint8(_popcount(keyOkBits));
        emit ResultAccepted(roundId, digest, scores, keyOkBits, openedOkBits, signers, best, winners);
    }

    // ───────────────────────────── settlement ─────────────────────────────

    /// Anyone may cancel a round that can't go ahead: nobody registered, a section wasn't sealed in time, nobody
    /// committed, or the committee didn't sign a result in time. Everything paid in is refunded.
    function cancel(uint256 roundId) external {
        Round storage r = _round(roundId);
        if (r.cancelled || r.finalized || !_cancellable(r)) revert WrongPhase();
        r.cancelled = true;
        emit RoundCancelled(roundId);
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
        if (asEntrant != 0) _entrants[roundId][msg.sender].claimed = true;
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

    function getCommittee(uint256 roundId) external view returns (bytes32[] memory) {
        _round(roundId);
        return _committee[roundId];
    }

    function getCommitteeKemHashes(uint256 roundId) external view returns (bytes32[] memory) {
        _round(roundId);
        return _committeeKem[roundId];
    }

    function getEntrant(uint256 roundId, address entrant) external view returns (Entrant memory) {
        return _entrants[roundId][entrant];
    }

    function getEntrants(uint256 roundId) external view returns (address[] memory) {
        return _entrantList[roundId];
    }

    function getScores(uint256 roundId) external view returns (uint16[] memory) {
        return _scores[roundId];
    }

    function cancellable(uint256 roundId) external view returns (bool) {
        Round storage r = _round(roundId);
        return !r.cancelled && !r.finalized && _cancellable(r);
    }

    /// What `account` could claim now. 0 until the round is finalised or cancelled.
    function claimable(uint256 roundId, address account) external view returns (uint256) {
        Round storage r = _round(roundId);
        if (!r.finalized && !r.cancelled) return 0;
        (uint256 a, uint256 b, uint256 c) = _owed(roundId, r, account);
        return a + b + c;
    }

    /// What the committee signs.
    function resultDigest(uint256 roundId, uint16[] calldata scores, uint256 keyOkBits, uint256 openedOkBits)
        public
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(
                RESULT_TAG, block.chainid, address(this), roundId, keccak256(abi.encode(scores)), keyOkBits, openedOkBits
            )
        );
    }

    /// The same key seal as SealedExam, bound to this contract: hash of the key items' ABI encoding, with a salt.
    function keySealOf(uint256 roundId, uint256 section, address setter, bytes32 keySalt, bytes32 keyItemsHash)
        public
        view
        returns (bytes32)
    {
        return keccak256(abi.encode(block.chainid, address(this), roundId, section, setter, keySalt, keyItemsHash));
    }

    function commitmentOf(uint256 roundId, address entrant, bytes32 salt, bytes32 answersHash, bytes32 transcriptHash)
        public
        view
        returns (bytes32)
    {
        return keccak256(abi.encode(block.chainid, address(this), roundId, entrant, salt, answersHash, transcriptHash));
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

    function _openWindow(Round storage r) private view returns (bool) {
        return !r.cancelled && r.sealedSections == r.sectionCount && block.timestamp >= r.commitDeadline
            && block.timestamp < r.openDeadline;
    }

    function _cancellable(Round storage r) private view returns (bool) {
        uint256 t = block.timestamp;
        if (r.registered == 0) return t >= r.registerDeadline;
        if (r.sealedSections != r.sectionCount) return t >= r.sealDeadline;
        if (r.committed == 0) return t >= r.commitDeadline;
        return t >= r.resultDeadline;
    }

    /// The result must describe this round: one score per registrant, none above the question count, accepted
    /// keys only for sections whose key was posted, accepted openings only for entrants who committed and posted.
    function _checkResult(
        uint256 roundId,
        Round storage r,
        uint16[] calldata scores,
        uint256 keyOkBits,
        uint256 openedOkBits
    ) private view {
        if (scores.length != r.registered) revert BadResult();
        if (keyOkBits >> r.sectionCount != 0 || openedOkBits >> r.registered != 0) revert BadResult();
        for (uint256 i = 0; i < r.sectionCount; i++) {
            if ((keyOkBits >> i) & 1 == 1 && !_sections[roundId][i].keyPosted) revert BadResult();
        }
        address[] storage list = _entrantList[roundId];
        for (uint256 i = 0; i < scores.length; i++) {
            if (scores[i] > r.questionCount) revert BadResult();
            bool ok = (openedOkBits >> i) & 1 == 1;
            if (ok && !_entrants[roundId][list[i]].openingPosted) revert BadResult();
            if (!ok && scores[i] != 0) revert BadResult();
        }
    }

    function _owed(uint256 roundId, Round storage r, address account)
        private
        view
        returns (uint256 asSponsor, uint256 asSetter, uint256 asEntrant)
    {
        bool isSponsor = account == r.sponsor && !r.sponsorClaimed;
        uint256 sIdx = _sectionOf[roundId][account];
        bool isSetter;
        bool keyOk;
        if (sIdx != 0) {
            Section storage sec = _sections[roundId][sIdx - 1];
            isSetter = sec.isSealed && !sec.bondClaimed;
            keyOk = (r.keyOkBits >> (sIdx - 1)) & 1 == 1;
        }
        Entrant storage e = _entrants[roundId][account];
        bool isEntrant = e.index != 0 && !e.claimed;

        // Cancelled (including a committee that never signed): everyone gets back what they paid in.
        if (r.cancelled) {
            if (isSponsor) asSponsor = r.prize;
            if (isSetter) asSetter = r.bond;
            if (isEntrant) asEntrant = r.stake;
            return (asSponsor, asSetter, asEntrant);
        }

        uint256 forfeitedBonds = r.bond * (r.sectionCount - r.keysOk);
        if (isSetter && keyOk) asSetter = r.bond;

        // No accepted opening: the sponsor takes back the prize, forfeited stakes and forfeited bonds.
        if (r.opened == 0) {
            if (isSponsor) asSponsor = r.prize + r.stake * r.registered + forfeitedBonds;
            return (asSponsor, asSetter, 0);
        }

        // Top scorers among accepted openings split the prize, forfeited stakes and forfeited bonds.
        uint256 pot = r.prize + r.stake * (r.registered - r.opened) + forfeitedBonds;
        if (isSponsor) asSponsor = pot % r.winners;
        if (isEntrant && (r.openedOkBits >> (e.index - 1)) & 1 == 1) {
            asEntrant = r.stake;
            if (_scores[roundId][e.index - 1] == r.bestScore) asEntrant += pot / r.winners;
        }
    }

    function _popcount(uint256 x) private pure returns (uint256 c) {
        while (x != 0) {
            c += x & 1;
            x >>= 1;
        }
    }

    function _pull(address from, uint256 amount) private {
        (bool ok, bytes memory ret) =
            address(usdc).call(abi.encodeCall(IERC20Min.transferFrom, (from, address(this), amount)));
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) revert TransferFailed();
    }

    function _push(address to, uint256 amount) private {
        (bool ok, bytes memory ret) = address(usdc).call(abi.encodeCall(IERC20Min.transfer, (to, amount)));
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) revert TransferFailed();
    }
}
