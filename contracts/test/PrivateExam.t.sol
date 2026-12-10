// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {PrivateExam, IERC20Min} from "../src/PrivateExam.sol";
import {MockUSDC} from "./SealedExam.t.sol";

contract PrivateExamTest is Test {
    MockUSDC usdc;
    PrivateExam exam;

    address sponsor = makeAddr("sponsor");
    address setterA = makeAddr("setterA");
    address setterB = makeAddr("setterB");
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    address carol = makeAddr("carol");

    uint256 constant PRIZE = 5_000_000;
    uint256 constant STAKE = 100_000;
    uint256 constant BOND = 1_000_000;
    bytes32 constant TAG = keccak256("viva-lamport-1");
    uint64 t0;

    bytes32[3] seeds = [keccak256("member 0"), keccak256("member 1"), keccak256("member 2")];

    function setUp() public {
        usdc = new MockUSDC();
        exam = new PrivateExam(IERC20Min(address(usdc)));
        t0 = uint64(vm.getBlockTimestamp());
        address[6] memory who = [sponsor, setterA, setterB, alice, bob, carol];
        for (uint256 i = 0; i < who.length; i++) {
            usdc.mint(who[i], 100_000_000);
            vm.prank(who[i]);
            usdc.approve(address(exam), type(uint256).max);
        }
    }

    // ── Lamport helpers (independent of src/lamport.ts; see Lamport.t.sol) ──

    function _secret(bytes32 seed, bytes32 label, uint256 j, uint256 b) internal pure returns (bytes32) {
        return keccak256(abi.encode(TAG, seed, label, j, b));
    }

    function _commitment(bytes32 seed, bytes32 label) internal pure returns (bytes32) {
        bytes32[512] memory words;
        for (uint256 j = 0; j < 256; j++) {
            words[2 * j] = keccak256(abi.encode(_secret(seed, label, j, 0)));
            words[2 * j + 1] = keccak256(abi.encode(_secret(seed, label, j, 1)));
        }
        return keccak256(abi.encodePacked(words));
    }

    function _sign(bytes32 seed, bytes32 label, bytes32 digest)
        internal
        pure
        returns (bytes32[256] memory revealed, bytes32[256] memory other)
    {
        uint256 d = uint256(digest);
        for (uint256 j = 0; j < 256; j++) {
            uint256 bit = (d >> (255 - j)) & 1;
            revealed[j] = _secret(seed, label, j, bit);
            other[j] = keccak256(abi.encode(_secret(seed, label, j, 1 - bit)));
        }
    }

    // ── round helpers ──

    function _deadlines() internal view returns (uint64[5] memory d) {
        d = [t0 + 100, t0 + 200, t0 + 300, t0 + 400, t0 + 500];
    }

    function _committee() internal view returns (bytes32[] memory c) {
        c = new bytes32[](3);
        for (uint256 i = 0; i < 3; i++) {
            c[i] = _commitment(seeds[i], bytes32(uint256(1)));
        }
    }

    /// The committee's ML-KEM-768 public keys (only their length and hashes matter on-chain).
    function _kem() internal pure returns (bytes[] memory k) {
        k = new bytes[](3);
        for (uint256 i = 0; i < 3; i++) {
            k[i] = new bytes(1184);
            k[i][1] = bytes1(uint8(0xc0 + i));
        }
    }

    function _create(uint256 prize, uint256 stake, uint256 bond) internal returns (uint256 id) {
        address[] memory setters = new address[](2);
        setters[0] = setterA;
        setters[1] = setterB;
        uint16[] memory counts = new uint16[](2);
        counts[0] = 3;
        counts[1] = 2;
        vm.prank(sponsor);
        id = exam.createRound(prize, stake, bond, setters, counts, _committee(), _kem(), 2, _deadlines());
    }

    function _pk(uint256 n) internal pure returns (bytes memory pk) {
        pk = new bytes(1184);
        pk[0] = bytes1(uint8(n));
    }

    function _register(uint256 id, address who) internal {
        vm.prank(who);
        exam.register(id, _pk(uint160(who)), "0xsui");
    }

    function _seal(uint256 id, uint256 section) internal {
        vm.prank(section == 0 ? setterA : setterB);
        exam.sealSection(id, section, keccak256(abi.encode("key", section)), keccak256("q"), keccak256("qe"), "blob-q");
    }

    function _commit(uint256 id, address who) internal {
        vm.prank(who);
        exam.commit(id, keccak256(abi.encode("answers", who)));
    }

    function _postKey(uint256 id, uint256 section) internal {
        vm.prank(section == 0 ? setterA : setterB);
        exam.postKey(id, section, keccak256("ke"), "blob-k");
    }

    function _postOpening(uint256 id, address who) internal {
        vm.prank(who);
        exam.postOpening(id, keccak256(abi.encode("opening", who)), "blob-o");
    }

    /// alice, bob, carol registered; both sections sealed; all three committed; both keys and all openings posted.
    function _fullRound() internal returns (uint256 id) {
        id = _create(PRIZE, STAKE, BOND);
        _register(id, alice);
        _register(id, bob);
        _register(id, carol);
        vm.warp(t0 + 100);
        _seal(id, 0);
        _seal(id, 1);
        _commit(id, alice);
        _commit(id, bob);
        _commit(id, carol);
        vm.warp(t0 + 300);
        _postKey(id, 0);
        _postKey(id, 1);
        _postOpening(id, alice);
        _postOpening(id, bob);
        _postOpening(id, carol);
        vm.warp(t0 + 400);
    }

    function _sigs(uint256 id, uint16[] memory scores, uint256 keyOk, uint256 openedOk, uint8[] memory signers)
        internal
        view
        returns (bytes32[256][] memory rev, bytes32[256][] memory oth)
    {
        bytes32 digest = exam.resultDigest(id, scores, keyOk, openedOk);
        rev = new bytes32[256][](signers.length);
        oth = new bytes32[256][](signers.length);
        for (uint256 i = 0; i < signers.length; i++) {
            uint8 m = signers[i] < 3 ? signers[i] : 0; // a non-member index signs with member 0's key
            (rev[i], oth[i]) = _sign(seeds[m], bytes32(uint256(1)), digest);
        }
    }

    function _submit(uint256 id, uint16[] memory scores, uint256 keyOk, uint256 openedOk, uint8[] memory signers)
        internal
    {
        (bytes32[256][] memory rev, bytes32[256][] memory oth) = _sigs(id, scores, keyOk, openedOk, signers);
        exam.submitResult(id, scores, keyOk, openedOk, signers, rev, oth);
    }

    /// Sign first, then expect `err` from submitResult itself (not from the digest read inside _sigs).
    function _submitReverts(
        uint256 id,
        uint16[] memory scores,
        uint256 keyOk,
        uint256 openedOk,
        uint8[] memory signers,
        bytes4 err
    ) internal {
        (bytes32[256][] memory rev, bytes32[256][] memory oth) = _sigs(id, scores, keyOk, openedOk, signers);
        vm.expectRevert(err);
        exam.submitResult(id, scores, keyOk, openedOk, signers, rev, oth);
    }

    function _scores(uint16 a, uint16 b, uint16 c) internal pure returns (uint16[] memory s) {
        s = new uint16[](3);
        s[0] = a;
        s[1] = b;
        s[2] = c;
    }

    function _signers(uint8 a, uint8 b) internal pure returns (uint8[] memory s) {
        s = new uint8[](2);
        s[0] = a;
        s[1] = b;
    }

    function _claim(uint256 id, address who) internal returns (uint256) {
        vm.prank(who);
        return exam.claim(id);
    }

    // ── createRound ──

    function test_createRound_rejectsBadParams() public {
        address[] memory setters = new address[](1);
        setters[0] = setterA;
        uint16[] memory counts = new uint16[](1);
        counts[0] = 3;
        bytes32[] memory c = _committee();
        uint64[5] memory d = _deadlines();
        vm.startPrank(sponsor);
        vm.expectRevert(PrivateExam.BadParams.selector); // threshold 1 of 3 is not a majority
        exam.createRound(PRIZE, STAKE, BOND, setters, counts, c, _kem(), 1, d);
        vm.expectRevert(PrivateExam.BadParams.selector); // threshold above committee size
        exam.createRound(PRIZE, STAKE, BOND, setters, counts, c, _kem(), 4, d);
        bytes32[] memory dup = new bytes32[](3);
        dup[0] = c[0];
        dup[1] = c[0];
        dup[2] = c[2];
        vm.expectRevert(PrivateExam.BadParams.selector); // the same key twice would let one member count twice
        exam.createRound(PRIZE, STAKE, BOND, setters, counts, dup, _kem(), 2, d);
        bytes32[] memory zero = new bytes32[](3);
        zero[0] = c[0];
        zero[1] = c[1];
        vm.expectRevert(PrivateExam.BadParams.selector);
        exam.createRound(PRIZE, STAKE, BOND, setters, counts, zero, _kem(), 2, d);
        uint64[5] memory flat = [t0 + 100, t0 + 200, t0 + 200, t0 + 400, t0 + 500];
        vm.expectRevert(PrivateExam.BadParams.selector);
        exam.createRound(PRIZE, STAKE, BOND, setters, counts, c, _kem(), 2, flat);
        uint64[5] memory past = [t0, t0 + 200, t0 + 300, t0 + 400, t0 + 500];
        vm.expectRevert(PrivateExam.BadParams.selector);
        exam.createRound(PRIZE, STAKE, BOND, setters, counts, c, _kem(), 2, past);
        vm.expectRevert(PrivateExam.BadParams.selector);
        exam.createRound(0, STAKE, BOND, setters, counts, c, _kem(), 2, d);
        vm.stopPrank();
    }

    function test_createRound_committeeEncryptionKeys() public {
        address[] memory setters = new address[](1);
        setters[0] = setterA;
        uint16[] memory counts = new uint16[](1);
        counts[0] = 3;
        bytes32[] memory c = _committee();
        uint64[5] memory d = _deadlines();
        bytes[] memory k = _kem();
        vm.startPrank(sponsor);
        bytes[] memory two = new bytes[](2);
        two[0] = k[0];
        two[1] = k[1];
        vm.expectRevert(PrivateExam.BadParams.selector); // one encryption key per member
        exam.createRound(PRIZE, STAKE, BOND, setters, counts, c, two, 2, d);
        bytes[] memory short = _kem();
        short[2] = new bytes(1183);
        vm.expectRevert(PrivateExam.BadParams.selector); // each must be an ML-KEM-768 key
        exam.createRound(PRIZE, STAKE, BOND, setters, counts, c, short, 2, d);
        vm.expectEmit(true, false, false, true, address(exam));
        emit PrivateExam.CommitteeKeys(1, k);
        uint256 id = exam.createRound(PRIZE, STAKE, BOND, setters, counts, c, k, 2, d);
        vm.stopPrank();
        bytes32[] memory h = exam.getCommitteeKemHashes(id);
        assertEq(h.length, 3);
        for (uint256 i = 0; i < 3; i++) {
            assertEq(h[i], keccak256(k[i]));
        }
    }

    function test_constructor_needsAToken() public {
        vm.expectRevert(PrivateExam.BadParams.selector);
        new PrivateExam(IERC20Min(address(0xdead))); // no code: transfers would "succeed" and move nothing
    }

    /// Vectors from src/core.ts (keySeal, commitment), pinned in test/private-core.test.ts too.
    function test_sealAndCommitment_matchTypeScript() public {
        address at = 0x5ea1ED0000000000000000000000000000000002;
        deployCodeTo("PrivateExam.sol:PrivateExam", abi.encode(address(usdc)), at);
        vm.chainId(5042002);
        PrivateExam p = PrivateExam(at);
        bytes32 salt = bytes32(uint256(0x3333333333333333333333333333333333333333333333333333333333333333));
        bytes32 transcript = bytes32(uint256(0x2222222222222222222222222222222222222222222222222222222222222222));
        // keyHash([{exact, ["paris"]}]) and answersHash(["paris", "41"]), as src/core.ts computes them
        bytes32 keyItems = 0xdccb459fbe964ddc903479999fe3e23c16088ad3df18325ec13940828911ebc3;
        bytes32 answers = 0x86f8840e38639664b4c581e01acf8894f7390de8ab02d51f9da0713e39d2fcb2;
        assertEq(p.keySealOf(7, 1, address(0xa1), salt, keyItems), 0xb15c4e575f1dde7dc11584d8cb231ccee013a8b82aaca62fb82a81f3223f2401);
        assertEq(p.commitmentOf(7, address(0xb2), salt, answers, transcript), 0x7c0aa52ae10a6e42e923e1376886b0f1fb87cd60c8e9206cae1ddb173d2f7b2c);
    }

    // ── register ──

    function test_register_rules() public {
        uint256 id = _create(PRIZE, STAKE, BOND);
        vm.prank(alice);
        vm.expectRevert(PrivateExam.BadParams.selector);
        exam.register(id, new bytes(1183), "");
        vm.prank(sponsor);
        vm.expectRevert(PrivateExam.PanelCannotEnter.selector);
        exam.register(id, _pk(1), "");
        vm.prank(setterB);
        vm.expectRevert(PrivateExam.PanelCannotEnter.selector);
        exam.register(id, _pk(1), "");

        uint256 before = usdc.balanceOf(alice);
        _register(id, alice);
        assertEq(before - usdc.balanceOf(alice), STAKE);
        assertEq(exam.getEntrant(id, alice).index, 1);
        assertEq(exam.getEntrant(id, alice).publicKeyHash, keccak256(_pk(uint160(alice))));
        vm.prank(alice);
        vm.expectRevert(PrivateExam.AlreadyRegistered.selector);
        exam.register(id, _pk(1), "");

        vm.warp(t0 + 100);
        vm.prank(bob);
        vm.expectRevert(PrivateExam.WrongPhase.selector);
        exam.register(id, _pk(2), "");
    }

    // ── seal and commit ──

    function test_seal_onlyAfterRegistrationAndBeforeDeadline() public {
        uint256 id = _create(PRIZE, STAKE, BOND);
        _register(id, alice);
        vm.prank(setterA);
        vm.expectRevert(PrivateExam.WrongPhase.selector); // registration still open: recipients not final
        exam.sealSection(id, 0, keccak256("k"), keccak256("q"), keccak256("qe"), "b");
        vm.warp(t0 + 100);
        vm.prank(bob);
        vm.expectRevert(PrivateExam.NotSetter.selector);
        exam.sealSection(id, 0, keccak256("k"), keccak256("q"), keccak256("qe"), "b");
        _seal(id, 0);
        vm.prank(setterA);
        vm.expectRevert(PrivateExam.WrongPhase.selector);
        exam.sealSection(id, 0, keccak256("k"), keccak256("q"), keccak256("qe"), "b");
        vm.warp(t0 + 200);
        vm.prank(setterB);
        vm.expectRevert(PrivateExam.WrongPhase.selector);
        exam.sealSection(id, 1, keccak256("k"), keccak256("q"), keccak256("qe"), "b");
    }

    function test_seal_needsAnEntrant() public {
        uint256 id = _create(PRIZE, STAKE, BOND);
        vm.warp(t0 + 100);
        vm.prank(setterA);
        vm.expectRevert(PrivateExam.WrongPhase.selector);
        exam.sealSection(id, 0, keccak256("k"), keccak256("q"), keccak256("qe"), "b");
    }

    function test_commit_rules() public {
        uint256 id = _create(PRIZE, STAKE, BOND);
        _register(id, alice);
        vm.warp(t0 + 100);
        _seal(id, 0);
        vm.prank(alice);
        vm.expectRevert(PrivateExam.WrongPhase.selector); // section 1 not sealed yet
        exam.commit(id, keccak256("a"));
        _seal(id, 1);
        vm.prank(bob);
        vm.expectRevert(PrivateExam.NotRegistered.selector);
        exam.commit(id, keccak256("a"));
        _commit(id, alice);
        vm.prank(alice);
        vm.expectRevert(PrivateExam.AlreadyCommitted.selector);
        exam.commit(id, keccak256("b"));
        vm.warp(t0 + 300);
        vm.prank(alice);
        vm.expectRevert(PrivateExam.WrongPhase.selector);
        exam.commit(id, keccak256("c"));
    }

    // ── openings ──

    function test_openings_onlyInTheOpenWindowAndOnce() public {
        uint256 id = _create(PRIZE, STAKE, BOND);
        _register(id, alice);
        _register(id, bob);
        vm.warp(t0 + 100);
        _seal(id, 0);
        _seal(id, 1);
        _commit(id, alice);
        vm.prank(alice);
        vm.expectRevert(PrivateExam.WrongPhase.selector); // before the commit deadline the committee could leak it
        exam.postOpening(id, keccak256("o"), "b");
        vm.prank(setterA);
        vm.expectRevert(PrivateExam.WrongPhase.selector);
        exam.postKey(id, 0, keccak256("k"), "b");
        vm.warp(t0 + 300);
        vm.prank(bob);
        vm.expectRevert(PrivateExam.NotCommitted.selector);
        exam.postOpening(id, keccak256("o"), "b");
        _postOpening(id, alice);
        vm.prank(alice);
        vm.expectRevert(PrivateExam.AlreadyPosted.selector);
        exam.postOpening(id, keccak256("o2"), "b");
        vm.prank(setterB);
        vm.expectRevert(PrivateExam.NotSetter.selector);
        exam.postKey(id, 0, keccak256("k"), "b");
        _postKey(id, 0);
        vm.prank(setterA);
        vm.expectRevert(PrivateExam.AlreadyPosted.selector);
        exam.postKey(id, 0, keccak256("k2"), "b");
        vm.warp(t0 + 400);
        vm.prank(setterB);
        vm.expectRevert(PrivateExam.WrongPhase.selector);
        exam.postKey(id, 1, keccak256("k"), "b");
    }

    // ── result ──

    function test_result_happyPath_paysTheTopScorer() public {
        uint256 id = _fullRound();
        _submit(id, _scores(4, 5, 2), 3, 7, _signers(0, 2));
        PrivateExam.Round memory r = exam.getRound(id);
        assertTrue(r.finalized);
        assertEq(r.bestScore, 5);
        assertEq(r.winners, 1);
        assertEq(_claim(id, bob), STAKE + PRIZE);
        assertEq(_claim(id, alice), STAKE);
        assertEq(_claim(id, carol), STAKE);
        assertEq(_claim(id, setterA), BOND);
        assertEq(_claim(id, setterB), BOND);
        vm.prank(sponsor);
        vm.expectRevert(PrivateExam.NothingToClaim.selector);
        exam.claim(id);
        assertEq(usdc.balanceOf(address(exam)), 0);
    }

    function test_result_needsAMajorityOfDistinctMembers() public {
        uint256 id = _fullRound();
        uint16[] memory s = _scores(4, 5, 2);
        uint8[] memory one = new uint8[](1);
        _submitReverts(id, s, 3, 7, one, PrivateExam.BadSignature.selector);
        // the same member twice is still one member
        _submitReverts(id, s, 3, 7, _signers(1, 1), PrivateExam.BadSignature.selector);
        // there is no member 3
        _submitReverts(id, s, 3, 7, _signers(0, 3), PrivateExam.BadSignature.selector);
    }

    function test_result_signaturesBindTheExactResult() public {
        uint256 id = _fullRound();
        uint16[] memory honest = _scores(4, 5, 2);
        bytes32 digest = exam.resultDigest(id, honest, 3, 7);
        bytes32[256][] memory rev = new bytes32[256][](2);
        bytes32[256][] memory oth = new bytes32[256][](2);
        (rev[0], oth[0]) = _sign(seeds[0], bytes32(uint256(1)), digest);
        (rev[1], oth[1]) = _sign(seeds[1], bytes32(uint256(1)), digest);
        vm.expectRevert(PrivateExam.BadSignature.selector); // signatures on the honest result, submitted with alice on top
        exam.submitResult(id, _scores(5, 5, 2), 3, 7, _signers(0, 1), rev, oth);
        vm.expectRevert(PrivateExam.BadSignature.selector); // ...or with a key dropped
        exam.submitResult(id, honest, 1, 7, _signers(0, 1), rev, oth);
        vm.expectRevert(PrivateExam.BadSignature.selector); // ...or attributed to other members
        exam.submitResult(id, honest, 3, 7, _signers(1, 2), rev, oth);
        exam.submitResult(id, honest, 3, 7, _signers(0, 1), rev, oth);
    }

    function test_result_mustDescribeThisRound() public {
        uint256 id = _fullRound();
        bytes4 bad = PrivateExam.BadResult.selector;
        uint16[] memory two = new uint16[](2);
        _submitReverts(id, two, 3, 3, _signers(0, 1), bad); // one score per registrant
        _submitReverts(id, _scores(6, 5, 2), 3, 7, _signers(0, 1), bad); // 6 > 5 questions
        _submitReverts(id, _scores(4, 5, 2), 7, 7, _signers(0, 1), bad); // there is no section 2
        _submitReverts(id, _scores(4, 5, 2), 3, 15, _signers(0, 1), bad); // there is no entrant 3
        _submitReverts(id, _scores(4, 5, 2), 3, 3, _signers(0, 1), bad); // an unopened entry can't score
    }

    function test_result_cantAcceptAnUnpostedKeyOrOpening() public {
        uint256 id = _create(PRIZE, STAKE, BOND);
        _register(id, alice);
        _register(id, bob);
        _register(id, carol);
        vm.warp(t0 + 100);
        _seal(id, 0);
        _seal(id, 1);
        _commit(id, alice);
        _commit(id, bob);
        vm.warp(t0 + 300);
        _postKey(id, 0);
        _postOpening(id, alice);
        vm.warp(t0 + 400);
        // section 1 never posted its key
        _submitReverts(id, _scores(3, 0, 0), 3, 1, _signers(0, 1), PrivateExam.BadResult.selector);
        // bob never posted an opening
        _submitReverts(id, _scores(3, 1, 0), 1, 3, _signers(0, 1), PrivateExam.BadResult.selector);
        _submit(id, _scores(3, 0, 0), 1, 1, _signers(0, 1));
        // alice wins: prize + bob's and carol's stakes + setterB's bond
        assertEq(_claim(id, alice), STAKE + PRIZE + 2 * STAKE + BOND);
        assertEq(_claim(id, setterA), BOND);
        vm.prank(setterB);
        vm.expectRevert(PrivateExam.NothingToClaim.selector);
        exam.claim(id);
        vm.prank(bob);
        vm.expectRevert(PrivateExam.NothingToClaim.selector);
        exam.claim(id);
        assertEq(usdc.balanceOf(address(exam)), 0);
    }

    function test_result_onlyInItsWindowAndOnlyOnce() public {
        uint256 id = _fullRound();
        vm.warp(t0 + 399);
        _submitReverts(id, _scores(4, 5, 2), 3, 7, _signers(0, 1), PrivateExam.WrongPhase.selector);
        vm.warp(t0 + 400);
        _submit(id, _scores(4, 5, 2), 3, 7, _signers(0, 1));
        _submitReverts(id, _scores(4, 5, 2), 3, 7, _signers(0, 1), PrivateExam.WrongPhase.selector);
        vm.expectRevert(PrivateExam.WrongPhase.selector);
        exam.cancel(id);
    }

    function test_result_tiesSplitAndTheRemainderGoesToTheSponsor() public {
        uint256 id = _create(PRIZE + 1, STAKE, BOND);
        _register(id, alice);
        _register(id, bob);
        _register(id, carol);
        vm.warp(t0 + 100);
        _seal(id, 0);
        _seal(id, 1);
        _commit(id, alice);
        _commit(id, bob);
        _commit(id, carol);
        vm.warp(t0 + 300);
        _postKey(id, 0);
        _postKey(id, 1);
        _postOpening(id, alice);
        _postOpening(id, bob);
        _postOpening(id, carol);
        vm.warp(t0 + 400);
        _submit(id, _scores(5, 5, 1), 3, 7, _signers(1, 2));
        uint256 half = (PRIZE + 1) / 2;
        assertEq(_claim(id, alice), STAKE + half);
        assertEq(_claim(id, bob), STAKE + half);
        assertEq(_claim(id, sponsor), (PRIZE + 1) % 2);
    }

    function test_result_nobodyOpened_sponsorTakesBackThePot() public {
        uint256 id = _fullRound();
        _submit(id, _scores(0, 0, 0), 3, 0, _signers(0, 1));
        assertEq(_claim(id, sponsor), PRIZE + 3 * STAKE);
        assertEq(_claim(id, setterA), BOND);
        assertEq(_claim(id, setterB), BOND);
        assertEq(usdc.balanceOf(address(exam)), 0);
    }

    // ── cancel: no money can get stuck ──

    function test_cancel_silentCommittee_refundsEveryone() public {
        uint256 id = _fullRound();
        vm.warp(t0 + 499);
        vm.expectRevert(PrivateExam.WrongPhase.selector);
        exam.cancel(id);
        vm.warp(t0 + 500);
        exam.cancel(id);
        // too late for a result now
        _submitReverts(id, _scores(4, 5, 2), 3, 7, _signers(0, 1), PrivateExam.WrongPhase.selector);
        assertEq(_claim(id, sponsor), PRIZE);
        assertEq(_claim(id, setterA), BOND);
        assertEq(_claim(id, setterB), BOND);
        assertEq(_claim(id, alice), STAKE);
        assertEq(_claim(id, bob), STAKE);
        assertEq(_claim(id, carol), STAKE);
        assertEq(usdc.balanceOf(address(exam)), 0);
    }

    function test_cancel_whenNobodyRegisters_orASectionIsntSealed_orNobodyCommits() public {
        uint256 id = _create(PRIZE, STAKE, BOND);
        vm.expectRevert(PrivateExam.WrongPhase.selector);
        exam.cancel(id);
        vm.warp(t0 + 100);
        exam.cancel(id);
        assertEq(_claim(id, sponsor), PRIZE);

        t0 = uint64(vm.getBlockTimestamp());
        id = _create(PRIZE, STAKE, BOND);
        _register(id, alice);
        vm.warp(t0 + 100);
        _seal(id, 0);
        vm.warp(t0 + 199);
        vm.expectRevert(PrivateExam.WrongPhase.selector);
        exam.cancel(id);
        vm.warp(t0 + 200);
        exam.cancel(id);
        assertEq(_claim(id, setterA), BOND);
        assertEq(_claim(id, alice), STAKE);

        t0 = uint64(vm.getBlockTimestamp());
        id = _create(PRIZE, STAKE, BOND);
        _register(id, alice);
        vm.warp(t0 + 100);
        _seal(id, 0);
        _seal(id, 1);
        vm.warp(t0 + 300); // nobody committed
        exam.cancel(id);
        assertEq(_claim(id, alice), STAKE);
        assertEq(_claim(id, setterA), BOND);
        assertEq(_claim(id, setterB), BOND);
        assertEq(_claim(id, sponsor), PRIZE);
    }

    /// Same vector as test/private-core.test.ts: the committee's TypeScript signs exactly what this contract checks.
    function test_resultDigest_matchesTypeScript() public {
        address at = 0x5ea1ED0000000000000000000000000000000002;
        deployCodeTo("PrivateExam.sol:PrivateExam", abi.encode(address(usdc)), at);
        vm.chainId(5042002);
        uint16[] memory s = new uint16[](3);
        s[0] = 4;
        s[1] = 5;
        assertEq(
            PrivateExam(at).resultDigest(7, s, 3, 3), 0xfb8b787064b21e1200c704426a129915c8f5c088a0a7d1e3209ed4ee2a279c27
        );
    }

    function test_claim_onlyOnce_perRole() public {
        uint256 id = _fullRound();
        _submit(id, _scores(4, 5, 2), 1, 7, _signers(0, 1)); // setterB's key refused: its bond joins the pot
        uint256 pot = PRIZE + BOND; // bob alone tops with 5
        assertEq(_claim(id, bob), STAKE + pot);
        assertEq(_claim(id, setterA), BOND);
        address[3] memory again = [bob, setterA, alice];
        _claim(id, alice);
        for (uint256 i = 0; i < again.length; i++) {
            vm.prank(again[i]);
            vm.expectRevert(PrivateExam.NothingToClaim.selector);
            exam.claim(id);
        }
    }

    function test_claim_sponsorOnlyOnce() public {
        uint256 id = _fullRound();
        _submit(id, _scores(0, 0, 0), 3, 0, _signers(0, 1)); // nobody opened: the sponsor takes the pot
        assertEq(_claim(id, sponsor), PRIZE + 3 * STAKE);
        vm.prank(sponsor);
        vm.expectRevert(PrivateExam.NothingToClaim.selector);
        exam.claim(id);
    }

    function test_cancelled_eachPartyRefundedOnce() public {
        uint256 id = _fullRound();
        vm.warp(t0 + 500);
        exam.cancel(id);
        address[4] memory who = [sponsor, setterA, alice, carol];
        for (uint256 i = 0; i < who.length; i++) {
            _claim(id, who[i]);
            vm.prank(who[i]);
            vm.expectRevert(PrivateExam.NothingToClaim.selector);
            exam.claim(id);
        }
    }

    function test_cancel_neverAfterAResult() public {
        uint256 id = _fullRound();
        _submit(id, _scores(4, 5, 2), 3, 7, _signers(0, 1));
        vm.warp(t0 + 10_000); // long after the result deadline: a cancel now would pay twice
        assertFalse(exam.cancellable(id));
        vm.expectRevert(PrivateExam.WrongPhase.selector);
        exam.cancel(id);
    }

    function test_blockedWinnerDoesNotFreezeOthers() public {
        uint256 id = _fullRound();
        _submit(id, _scores(4, 5, 2), 3, 7, _signers(0, 1));
        usdc.setBlocked(bob, true);
        vm.prank(bob);
        vm.expectRevert(PrivateExam.TransferFailed.selector);
        exam.claim(id);
        assertEq(_claim(id, alice), STAKE);
        assertEq(_claim(id, setterA), BOND);
    }

    // ── conservation: every path pays out exactly what came in ──

    function testFuzz_conservation(uint256 seed, uint96 prize, uint64 stake, uint64 bond, uint8 path) public {
        prize = uint96(bound(prize, 1, 1e12));
        stake = uint64(bound(stake, 1, 1e9));
        bond = uint64(bound(bond, 0, 1e9));
        usdc.mint(sponsor, prize);
        usdc.mint(setterA, bond);
        usdc.mint(setterB, bond);
        uint256 id = _create(prize, stake, bond);
        uint256 n = seed % 4; // 0..3 entrants
        address[3] memory who = [alice, bob, carol];
        for (uint256 i = 0; i < n; i++) {
            usdc.mint(who[i], stake);
            _register(id, who[i]);
        }

        uint256 p = path % 6;
        if (n == 0 || p == 0) {
            vm.warp(t0 + 100);
            if (n > 0) _seal(id, 0); // setterB never seals
            vm.warp(t0 + 200);
            exam.cancel(id);
        } else {
            vm.warp(t0 + 100);
            _seal(id, 0);
            _seal(id, 1);
            uint256 committedBits;
            for (uint256 i = 0; i < n; i++) {
                if (uint256(keccak256(abi.encode(seed, i, "c"))) % 4 != 0) {
                    _commit(id, who[i]);
                    committedBits |= 1 << i;
                }
            }
            vm.warp(t0 + 300);
            uint256 keyBits;
            if (p != 1) {
                _postKey(id, 0);
                keyBits |= 1;
            }
            if (p >= 3) {
                _postKey(id, 1);
                keyBits |= 2;
            }
            uint256 openedBits;
            for (uint256 i = 0; i < n; i++) {
                if ((committedBits >> i) & 1 == 1 && uint256(keccak256(abi.encode(seed, i, "o"))) % 3 != 0) {
                    _postOpening(id, who[i]);
                    openedBits |= 1 << i;
                }
            }
            if (committedBits == 0 || p == 5) {
                vm.warp(t0 + 500); // nobody committed, or the committee stays silent
                exam.cancel(id);
            } else {
                vm.warp(t0 + 400);
                uint16[] memory scores = new uint16[](n);
                for (uint256 i = 0; i < n; i++) {
                    if ((openedBits >> i) & 1 == 1) scores[i] = uint16(uint256(keccak256(abi.encode(seed, i, "s"))) % 6);
                }
                _submit(id, scores, keyBits, openedBits, _signers(0, 2));
            }
        }

        address[6] memory everyone = [sponsor, setterA, setterB, alice, bob, carol];
        for (uint256 i = 0; i < everyone.length; i++) {
            if (exam.claimable(id, everyone[i]) > 0) _claim(id, everyone[i]);
        }
        assertEq(usdc.balanceOf(address(exam)), 0, "USDC left in the contract");
    }
}
