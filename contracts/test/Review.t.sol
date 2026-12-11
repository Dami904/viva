// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {SealedExam, IERC20} from "../src/SealedExam.sol";
import {PrivateExam, IERC20Min} from "../src/PrivateExam.sol";
import {MockUSDC} from "./SealedExam.t.sol";

/// Tests added by the security review. Each name carries the finding ID it covers (F-01 ... F-13); see the report.
contract ReviewSealedExamTest is Test {
    MockUSDC usdc;
    SealedExam exam;

    address sponsor = makeAddr("sponsor");
    address setterA = makeAddr("setterA");
    address setterB = makeAddr("setterB");
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");

    uint256 constant PRIZE = 5_000_000;
    uint256 constant STAKE = 100_000;
    uint256 constant BOND = 1_000_000;
    bytes32 constant SALT = keccak256("key salt");
    bytes32 constant T_HASH = keccak256("transcript");
    uint32 constant D = 100;
    uint64 t0;

    function setUp() public {
        usdc = new MockUSDC();
        exam = new SealedExam(IERC20(address(usdc)));
        t0 = uint64(block.timestamp);
        address[5] memory who = [sponsor, setterA, setterB, alice, bob];
        for (uint256 i = 0; i < who.length; i++) {
            usdc.mint(who[i], 100_000_000);
            vm.prank(who[i]);
            usdc.approve(address(exam), type(uint256).max);
        }
    }

    // ── helpers: one setter (section of 1 numeric question), or two setters with a far-future deadline ──

    function _numKey() internal pure returns (SealedExam.KeyItem[] memory k) {
        k = new SealedExam.KeyItem[](1);
        k[0].kind = 2;
        k[0].accept = new string[](0);
        k[0].value = 42e9;
        k[0].tolerance = 0;
    }

    function _soloRound() internal returns (uint256 id) {
        address[] memory s = new address[](1);
        s[0] = setterA;
        uint16[] memory c = new uint16[](1);
        c[0] = 1;
        vm.prank(sponsor);
        id = exam.createRound(PRIZE, STAKE, BOND, s, c, t0 + 50, D, D, D);
        bytes32 seal = exam.keySealOf(id, 0, setterA, SALT, _numKey());
        vm.prank(setterA);
        exam.sealSection(id, 0, seal, keccak256("q"), "blob-q", keccak256("r"));
    }

    function _one(string memory a) internal pure returns (string[] memory x) {
        x = new string[](1);
        x[0] = a;
    }

    function _commit(uint256 id, address who, string memory answer) internal {
        bytes32 c = exam.commitmentOf(id, who, "s", _one(answer), T_HASH);
        vm.prank(who);
        exam.commit(id, c);
    }

    function _claim(uint256 id, address who) internal returns (uint256 got) {
        uint256 before = usdc.balanceOf(who);
        vm.prank(who);
        exam.claim(id);
        got = usdc.balanceOf(who) - before;
    }

    // ── F-01: constructor must reject a token address that holds no code ──

    // One expectation per test: an expected revert ends the test, so a second check in the same test never runs.
    function test_F01_constructorRejectsTheZeroAddress() public {
        vm.expectRevert(SealedExam.BadParams.selector);
        new SealedExam(IERC20(address(0)));
    }

    function test_F01_constructorRejectsAnAddressWithNoCode() public {
        vm.expectRevert(SealedExam.BadParams.selector);
        new SealedExam(IERC20(makeAddr("an EOA, not a token")));
    }

    function test_F01_constructorAcceptsAContract() public {
        SealedExam ok = new SealedExam(IERC20(address(usdc)));
        assertEq(address(ok.usdc()), address(usdc));
    }

    // ── F-02: parseNumber must return (false, 0) on oversized input, never panic ──

    function test_F02_parseNumber_oversizedInputReturnsFalse() public view {
        bytes memory nines = new bytes(78); // 78 digits overflowed `whole` before the fix
        bytes memory long = new bytes(300);
        for (uint256 i = 0; i < nines.length; i++) {
            nines[i] = "9";
        }
        for (uint256 i = 0; i < long.length; i++) {
            long[i] = "7";
        }
        (bool ok, int256 v) = exam.parseNumber(string(nines));
        assertFalse(ok);
        assertEq(v, 0);
        (ok, v) = exam.parseNumber(string(long));
        assertFalse(ok);
        assertEq(v, 0);
        (ok, v) = exam.parseNumber("123456789012345678901234567890123"); // 33 bytes
        assertFalse(ok);
        assertEq(v, 0);
    }

    function test_F02_parseNumber_validBoundariesUnchanged() public view {
        (bool ok, int256 v) = exam.parseNumber("-999999999999999999.999999999"); // 29 bytes, the longest valid
        assertTrue(ok);
        assertEq(v, -999999999999999999999999999);
        (ok, v) = exam.parseNumber("0.000000001");
        assertTrue(ok);
        assertEq(v, 1);
        (ok, v) = exam.parseNumber("42");
        assertTrue(ok);
        assertEq(v, 42e9);
        (ok,) = exam.parseNumber("1234567890123456789"); // 19 integer digits
        assertFalse(ok);
        (ok,) = exam.parseNumber("0.0000000001"); // 10 fractional digits
        assertFalse(ok);
    }

    function testFuzz_F02_parseNumber_neverReverts(string calldata s) public view {
        (bool ok, int256 v) = exam.parseNumber(s);
        if (!ok) assertEq(v, 0);
        else assertLe(uint256(v < 0 ? -v : v), exam.MAX_NUMERIC());
    }

    /// Scoring is unchanged: reveal() still rejects an over-long answer as non-canonical, before it is parsed.
    function test_F02_reveal_overlongAnswerStillNotCanonical() public {
        uint256 id = _soloRound();
        string memory tooLong = "123456789012345678901234567890123"; // 33 bytes
        _commit(id, alice, tooLong);
        vm.warp(t0 + 100);
        vm.prank(setterA);
        exam.revealKey(id, 0, SALT, _numKey(), "blob-r");
        vm.prank(alice);
        vm.expectRevert(SealedExam.NotCanonical.selector);
        exam.reveal(id, "s", _one(tooLong), T_HASH, "t");
        // and a valid answer on the same key scores exactly as before
        vm.prank(alice);
        vm.expectRevert(SealedExam.CommitmentMismatch.selector); // the committed answer was the long one
        exam.reveal(id, "s", _one("42"), T_HASH, "t");
    }

    function test_F02_exactScoring_unchangedForValidAnswers() public {
        uint256 id = _soloRound();
        _commit(id, alice, "42");
        _commit(id, bob, "42.000000001");
        vm.warp(t0 + 100);
        vm.prank(setterA);
        exam.revealKey(id, 0, SALT, _numKey(), "blob-r");
        vm.prank(alice);
        exam.reveal(id, "s", _one("42"), T_HASH, "t");
        vm.prank(bob);
        exam.reveal(id, "s", _one("42.000000001"), T_HASH, "t");
        assertEq(exam.getEntry(id, alice).score, 1);
        assertEq(exam.getEntry(id, bob).score, 0); // tolerance 0
    }

    // ── F-03 (open): an unbounded assemble deadline keeps sealed bonds and the prize locked ──

    function _twoSetterRound(uint64 assembleDeadline, uint32 cd, uint32 kd, uint32 rd) internal returns (uint256) {
        address[] memory s = new address[](2);
        s[0] = setterA;
        s[1] = setterB;
        uint16[] memory c = new uint16[](2);
        c[0] = 1;
        c[1] = 1;
        vm.prank(sponsor);
        return exam.createRound(PRIZE, STAKE, BOND, s, c, assembleDeadline, cd, kd, rd);
    }

    function test_F03_capIsThirtyDays() public view {
        assertEq(exam.MAX_PHASE_SECONDS(), 30 days);
    }

    function test_F03_assembleDeadlineBeyondTheCapIsRejected() public {
        uint64 cap = uint64(block.timestamp + exam.MAX_PHASE_SECONDS());
        vm.expectRevert(SealedExam.BadParams.selector);
        _twoSetterRound(cap + 1, D, D, D);
    }

    function test_F03_phaseDurationBeyondTheCapIsRejected() public {
        uint32 tooLong = uint32(exam.MAX_PHASE_SECONDS() + 1);
        vm.expectRevert(SealedExam.BadParams.selector);
        _twoSetterRound(t0 + 50, tooLong, D, D);
    }

    function test_F03_keyDurationBeyondTheCapIsRejected() public {
        uint32 tooLong = uint32(exam.MAX_PHASE_SECONDS() + 1);
        vm.expectRevert(SealedExam.BadParams.selector);
        _twoSetterRound(t0 + 50, D, tooLong, D);
    }

    function test_F03_revealDurationBeyondTheCapIsRejected() public {
        uint32 tooLong = uint32(exam.MAX_PHASE_SECONDS() + 1);
        vm.expectRevert(SealedExam.BadParams.selector);
        _twoSetterRound(t0 + 50, D, D, tooLong);
    }

    function test_F03_everythingAtExactlyTheCapIsAccepted_andCancelStillRefunds() public {
        uint256 cap = exam.MAX_PHASE_SECONDS();
        uint256 id = _twoSetterRound(uint64(block.timestamp + cap), uint32(cap), uint32(cap), uint32(cap));
        bytes32 seal = exam.keySealOf(id, 0, setterA, SALT, _numKey());
        vm.prank(setterA);
        exam.sealSection(id, 0, seal, keccak256("q"), "blob-q", keccak256("r"));
        // setter B never seals: at the latest after the capped assemble window, anyone can cancel and refund.
        vm.warp(block.timestamp + cap);
        exam.cancel(id);
        assertEq(_claim(id, setterA), BOND);
        assertEq(_claim(id, sponsor), PRIZE);
        assertEq(usdc.balanceOf(address(exam)), 0, "every unit paid in was paid out");
    }

    // ── F-06 (open, documentation): forfeited stakes DO go to the winners, whatever LIMITATIONS.md says ──

    function test_F06_forfeitedStakeIsPaidToTheWinner() public {
        uint256 id = _soloRound();
        _commit(id, alice, "42");
        _commit(id, bob, "42");
        vm.warp(t0 + 100);
        vm.prank(setterA);
        exam.revealKey(id, 0, SALT, _numKey(), "blob-r");
        vm.prank(alice);
        exam.reveal(id, "s", _one("42"), T_HASH, "t"); // bob never reveals
        vm.warp(t0 + 300);
        exam.finalize(id);
        assertEq(_claim(id, alice), STAKE + PRIZE + STAKE, "own stake + prize + bob's forfeited stake");
        assertEq(_claim(id, setterA), BOND);
        vm.prank(bob);
        vm.expectRevert(SealedExam.NothingToClaim.selector);
        exam.claim(id);
        assertEq(usdc.balanceOf(address(exam)), 0, "every unit paid in was paid out");
    }
}

contract ReviewPrivateExamTest is Test {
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

    // ── Lamport helpers (same construction as PrivateExam.t.sol) ──

    function _secret(bytes32 seed, uint256 j, uint256 b) internal pure returns (bytes32) {
        return keccak256(abi.encode(TAG, seed, bytes32(uint256(1)), j, b));
    }

    function _commitment(bytes32 seed) internal pure returns (bytes32) {
        bytes32[512] memory words;
        for (uint256 j = 0; j < 256; j++) {
            words[2 * j] = keccak256(abi.encode(_secret(seed, j, 0)));
            words[2 * j + 1] = keccak256(abi.encode(_secret(seed, j, 1)));
        }
        return keccak256(abi.encodePacked(words));
    }

    function _sign(bytes32 seed, bytes32 digest)
        internal
        pure
        returns (bytes32[256] memory revealed, bytes32[256] memory other)
    {
        uint256 d = uint256(digest);
        for (uint256 j = 0; j < 256; j++) {
            uint256 bit = (d >> (255 - j)) & 1;
            revealed[j] = _secret(seed, j, bit);
            other[j] = keccak256(abi.encode(_secret(seed, j, 1 - bit)));
        }
    }

    function _deadlines() internal view returns (uint64[5] memory d) {
        d = [t0 + 100, t0 + 200, t0 + 300, t0 + 400, t0 + 500];
    }

    function _committee() internal view returns (bytes32[] memory c) {
        c = new bytes32[](3);
        for (uint256 i = 0; i < 3; i++) {
            c[i] = _commitment(seeds[i]);
        }
    }

    function _kem() internal pure returns (bytes[] memory k) {
        k = new bytes[](3);
        for (uint256 i = 0; i < 3; i++) {
            k[i] = new bytes(1184);
            k[i][1] = bytes1(uint8(0xc0 + i));
        }
    }

    function _create() internal returns (uint256 id) {
        address[] memory setters = new address[](2);
        setters[0] = setterA;
        setters[1] = setterB;
        uint16[] memory counts = new uint16[](2);
        counts[0] = 3;
        counts[1] = 2;
        vm.prank(sponsor);
        id = exam.createRound(PRIZE, STAKE, BOND, setters, counts, _committee(), _kem(), 2, _deadlines());
    }

    function _createWith(uint64[5] memory d) internal returns (uint256 id) {
        address[] memory setters = new address[](2);
        setters[0] = setterA;
        setters[1] = setterB;
        uint16[] memory counts = new uint16[](2);
        counts[0] = 3;
        counts[1] = 2;
        vm.prank(sponsor);
        id = exam.createRound(PRIZE, STAKE, BOND, setters, counts, _committee(), _kem(), 2, d);
    }

    function test_F03_private_capIsThirtyDays() public view {
        assertEq(exam.MAX_PHASE_SECONDS(), 30 days);
    }

    function test_F03_private_registerDeadlineBeyondTheCapIsRejected() public {
        uint64 cap = uint64(block.timestamp + exam.MAX_PHASE_SECONDS());
        vm.expectRevert(PrivateExam.BadParams.selector);
        _createWith([cap + 1, cap + 2, cap + 3, cap + 4, cap + 5]);
    }

    function test_F03_private_phaseGapBeyondTheCapIsRejected() public {
        uint64 gap = uint64(exam.MAX_PHASE_SECONDS() + 1);
        for (uint256 i = 1; i < 5; i++) {
            uint64[5] memory d = _deadlines();
            for (uint256 j = i; j < 5; j++) {
                d[j] += gap;
            }
            // One gap per run: each run checks that the cap on the gap before deadline i holds.
            (bool ok, bytes memory err) = address(this).call(abi.encodeCall(this.createExternally, (d)));
            assertFalse(ok, "a phase longer than the cap must be rejected");
            assertEq(bytes4(err), PrivateExam.BadParams.selector, "rejected for the cap, not something else");
        }
    }

    function createExternally(uint64[5] memory d) external returns (uint256) {
        return _createWith(d);
    }

    function test_F03_private_everythingAtExactlyTheCapIsAccepted() public {
        uint64 cap = uint64(exam.MAX_PHASE_SECONDS());
        uint64 t = uint64(block.timestamp);
        _createWith([t + cap, t + 2 * cap, t + 3 * cap, t + 4 * cap, t + 5 * cap]);
    }

    function _pk(uint256 n) internal pure returns (bytes memory pk) {
        pk = new bytes(1184);
        pk[0] = bytes1(uint8(n));
    }

    function _fullRound() internal returns (uint256 id) {
        id = _create();
        address[3] memory es = [alice, bob, carol];
        for (uint256 i = 0; i < 3; i++) {
            vm.prank(es[i]);
            exam.register(id, _pk(i + 1), "0xsui");
        }
        vm.warp(t0 + 100);
        for (uint256 s = 0; s < 2; s++) {
            vm.prank(s == 0 ? setterA : setterB);
            exam.sealSection(id, s, keccak256(abi.encode("key", s)), keccak256("q"), keccak256("qe"), "blob-q");
        }
        for (uint256 i = 0; i < 3; i++) {
            vm.prank(es[i]);
            exam.commit(id, keccak256(abi.encode("answers", es[i])));
        }
        vm.warp(t0 + 300);
        for (uint256 s = 0; s < 2; s++) {
            vm.prank(s == 0 ? setterA : setterB);
            exam.postKey(id, s, keccak256("ke"), "blob-k");
        }
        for (uint256 i = 0; i < 3; i++) {
            vm.prank(es[i]);
            exam.postOpening(id, keccak256(abi.encode("opening", es[i])), "blob-o");
        }
        vm.warp(t0 + 400);
    }

    function _scores(uint16 a, uint16 b, uint16 c) internal pure returns (uint16[] memory s) {
        s = new uint16[](3);
        s[0] = a;
        s[1] = b;
        s[2] = c;
    }

    function _claim(uint256 id, address who) internal returns (uint256 got) {
        uint256 before = usdc.balanceOf(who);
        vm.prank(who);
        exam.claim(id);
        got = usdc.balanceOf(who) - before;
    }

    // ── F-04 (open): 64 sybil registrations fill the round and lock honest entrants out ──

    function test_F04_registrationCapCanBeFilledBySybils() public {
        uint256 id = _create();
        for (uint256 i = 0; i < 64; i++) {
            address sybil = address(uint160(0x5b110000 + i));
            usdc.mint(sybil, STAKE);
            vm.startPrank(sybil);
            usdc.approve(address(exam), STAKE);
            exam.register(id, _pk(i), "");
            vm.stopPrank();
        }
        vm.prank(alice);
        vm.expectRevert(PrivateExam.BadParams.selector);
        exam.register(id, _pk(200), "0xsui");
        assertEq(exam.getRound(id).registered, 64);
    }

    // ── F-05 (open): split signatures over different digests cannot settle; cancel then refunds everyone ──

    function test_F05_splitCommittee_cannotSettle_thenEveryoneIsRefunded() public {
        uint256 id = _fullRound();
        uint16[] memory a = _scores(3, 2, 1);
        uint16[] memory b = _scores(3, 2, 0); // the other member decrypted a different opening set
        bytes32 da = exam.resultDigest(id, a, 3, 7);
        bytes32 db = exam.resultDigest(id, b, 3, 7);
        assertTrue(da != db);

        uint8[] memory signers = new uint8[](2);
        signers[0] = 0;
        signers[1] = 1;
        bytes32[256][] memory rev = new bytes32[256][](2);
        bytes32[256][] memory oth = new bytes32[256][](2);
        (rev[0], oth[0]) = _sign(seeds[0], da);
        (rev[1], oth[1]) = _sign(seeds[1], db);
        vm.expectRevert(PrivateExam.BadSignature.selector);
        exam.submitResult(id, a, 3, 7, signers, rev, oth);
        (rev[0], oth[0]) = _sign(seeds[0], db);
        (rev[1], oth[1]) = _sign(seeds[1], da);
        vm.expectRevert(PrivateExam.BadSignature.selector);
        exam.submitResult(id, a, 3, 7, signers, rev, oth);

        vm.warp(t0 + 500);
        vm.expectRevert(PrivateExam.WrongPhase.selector);
        exam.submitResult(id, a, 3, 7, signers, rev, oth);
        exam.cancel(id);

        assertEq(_claim(id, sponsor), PRIZE);
        assertEq(_claim(id, setterA), BOND);
        assertEq(_claim(id, setterB), BOND);
        assertEq(_claim(id, alice), STAKE);
        assertEq(_claim(id, bob), STAKE);
        assertEq(_claim(id, carol), STAKE);
        assertEq(usdc.balanceOf(address(exam)), 0, "everything paid in is refunded");
    }

    // ── F-08 (accepted): the contract cannot see a Lamport key reused across rounds ──

    function test_F08_sameCommitteeCommitmentsAcceptedInTwoRounds() public {
        uint256 one = _create();
        uint256 two = _create();
        assertEq(exam.getCommittee(one)[0], exam.getCommittee(two)[0]);
    }

    // ── conservation: a settled round pays out exactly what was paid in (also covers F-06 for PrivateExam) ──

    function test_F06_privateExam_forfeitedStakesGoToTheWinners_andNothingIsLeft() public {
        uint256 id = _fullRound();
        uint16[] memory sc = _scores(3, 1, 0);
        // carol's opening is not accepted: openedOkBits = 0b011, her score must be 0
        bytes32 digest = exam.resultDigest(id, sc, 3, 3);
        uint8[] memory signers = new uint8[](2);
        signers[0] = 0;
        signers[1] = 2;
        bytes32[256][] memory rev = new bytes32[256][](2);
        bytes32[256][] memory oth = new bytes32[256][](2);
        (rev[0], oth[0]) = _sign(seeds[0], digest);
        (rev[1], oth[1]) = _sign(seeds[2], digest);
        exam.submitResult(id, sc, 3, 3, signers, rev, oth);

        assertEq(_claim(id, alice), STAKE + PRIZE + STAKE, "own stake + prize + carol's forfeited stake");
        assertEq(_claim(id, bob), STAKE);
        assertEq(_claim(id, setterA), BOND);
        assertEq(_claim(id, setterB), BOND);
        vm.prank(carol);
        vm.expectRevert(PrivateExam.NothingToClaim.selector);
        exam.claim(id);
        assertEq(usdc.balanceOf(address(exam)), 0);
    }
}
