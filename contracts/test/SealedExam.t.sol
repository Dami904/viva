// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {SealedExam, IERC20} from "../src/SealedExam.sol";

/// 6-decimal token with a blocklist, like USDC on Arc: a transfer to a blocked address reverts.
contract MockUSDC {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    mapping(address => bool) public blocked;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function setBlocked(address who, bool b) external {
        blocked[who] = b;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        require(!blocked[to] && !blocked[msg.sender], "blocked");
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        require(!blocked[to] && !blocked[from], "blocked");
        allowance[from][msg.sender] -= amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        return true;
    }
}

contract SealedExamTest is Test {
    MockUSDC usdc;
    SealedExam exam;

    address sponsor = makeAddr("sponsor");
    address setterA = makeAddr("setterA");
    address setterB = makeAddr("setterB");
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    address carol = makeAddr("carol");

    uint256 constant PRIZE = 5_000_000; // 5 USDC
    uint256 constant STAKE = 100_000; // 0.1 USDC
    uint256 constant BOND = 1_000_000; // 1 USDC
    bytes32 constant SALT = keccak256("key salt");
    bytes32 constant Q_HASH = keccak256("questions");
    bytes32 constant R_HASH = keccak256("reasons");
    bytes32 constant T_HASH = keccak256("transcript");
    uint32 constant D = 100; // each phase lasts 100 s

    uint64 t0;

    function setUp() public {
        usdc = new MockUSDC();
        exam = new SealedExam(IERC20(address(usdc)));
        t0 = uint64(block.timestamp);
        address[6] memory who = [sponsor, setterA, setterB, alice, bob, carol];
        for (uint256 i = 0; i < who.length; i++) {
            usdc.mint(who[i], 100_000_000);
            vm.prank(who[i]);
            usdc.approve(address(exam), type(uint256).max);
        }
    }

    // ── helpers ──

    function _exact(string memory a) internal pure returns (SealedExam.KeyItem memory k) {
        k.kind = 1;
        k.accept = new string[](1);
        k.accept[0] = a;
    }

    function _exact2(string memory a, string memory b) internal pure returns (SealedExam.KeyItem memory k) {
        k.kind = 1;
        k.accept = new string[](2);
        k.accept[0] = a;
        k.accept[1] = b;
    }

    function _num(int256 value, uint256 tol) internal pure returns (SealedExam.KeyItem memory k) {
        k.kind = 2;
        k.accept = new string[](0);
        k.value = value;
        k.tolerance = tol;
    }

    /// Section A: "b" ; 42 +/- 0.5.
    function _keyA() internal pure returns (SealedExam.KeyItem[] memory k) {
        k = new SealedExam.KeyItem[](2);
        k[0] = _exact("b");
        k[1] = _num(42e9, 0.5e9);
    }

    /// Section B: "paris" or "paris-france".
    function _keyB() internal pure returns (SealedExam.KeyItem[] memory k) {
        k = new SealedExam.KeyItem[](1);
        k[0] = _exact2("paris", "paris-france");
    }

    function _ans(string memory a, string memory b, string memory c) internal pure returns (string[] memory x) {
        x = new string[](3);
        x[0] = a;
        x[1] = b;
        x[2] = c;
    }

    function _create(uint256 prize, uint256 stake, uint256 bond) internal returns (uint256 id) {
        address[] memory s = new address[](2);
        s[0] = setterA;
        s[1] = setterB;
        uint16[] memory c = new uint16[](2);
        c[0] = 2;
        c[1] = 1;
        vm.prank(sponsor);
        id = exam.createRound(prize, stake, bond, s, c, t0 + 50, D, D, D);
    }

    function _seal(uint256 id, uint256 sec) internal {
        address who = sec == 0 ? setterA : setterB;
        bytes32 seal = exam.keySealOf(id, sec, who, SALT, sec == 0 ? _keyA() : _keyB());
        vm.prank(who);
        exam.sealSection(id, sec, seal, Q_HASH, "blob-q", R_HASH);
    }

    /// A two-setter round, open for entries. commit < t0+100, keys < t0+200, reveals < t0+300.
    function _open() internal returns (uint256 id) {
        id = _create(PRIZE, STAKE, BOND);
        _seal(id, 0);
        _seal(id, 1);
    }

    function _commit(uint256 id, address who, bytes32 salt, string[] memory answers) internal {
        bytes32 c = exam.commitmentOf(id, who, salt, answers, T_HASH);
        vm.prank(who);
        exam.commit(id, c);
    }

    function _key(uint256 id, uint256 sec) internal {
        if (block.timestamp < t0 + 100) vm.warp(t0 + 100);
        vm.prank(sec == 0 ? setterA : setterB);
        exam.revealKey(id, sec, SALT, sec == 0 ? _keyA() : _keyB(), "blob-r");
    }

    function _reveal(uint256 id, address who, bytes32 salt, string[] memory answers) internal {
        vm.prank(who);
        exam.reveal(id, salt, answers, T_HASH, "blob-t");
    }

    function _claim(uint256 id, address who) internal returns (uint256 got) {
        uint256 before = usdc.balanceOf(who);
        vm.prank(who);
        exam.claim(id);
        got = usdc.balanceOf(who) - before;
    }

    function _expectNothing(uint256 id, address who) internal {
        vm.prank(who);
        vm.expectRevert(SealedExam.NothingToClaim.selector);
        exam.claim(id);
    }

    // ── happy path ──

    function test_winnerTakesPrize_everyoneElseMadeWhole() public {
        uint256 id = _open();
        assertEq(usdc.balanceOf(address(exam)), PRIZE + 2 * BOND);
        _commit(id, alice, "a", _ans("b", "42.5", "paris-france")); // 3
        _commit(id, bob, "b", _ans("b", "41", "rome")); // 1
        _key(id, 0);
        _key(id, 1);
        _reveal(id, alice, "a", _ans("b", "42.5", "paris-france"));
        _reveal(id, bob, "b", _ans("b", "41", "rome"));
        assertEq(exam.getEntry(id, alice).score, 3);
        assertEq(exam.getEntry(id, bob).score, 1);
        assertEq(exam.claimable(id, alice), 0, "nothing before finalize");

        exam.finalize(id); // early: all keys and all entries are open
        assertEq(_claim(id, alice), STAKE + PRIZE);
        assertEq(_claim(id, bob), STAKE);
        assertEq(_claim(id, setterA), BOND);
        assertEq(_claim(id, setterB), BOND);
        _expectNothing(id, sponsor);
        assertEq(usdc.balanceOf(address(exam)), 0);
    }

    function test_soloRound_sponsorIsTheOnlySetter() public {
        address[] memory s = new address[](1);
        s[0] = sponsor;
        uint16[] memory c = new uint16[](1);
        c[0] = 2;
        vm.startPrank(sponsor);
        uint256 id = exam.createRound(PRIZE, STAKE, BOND, s, c, t0 + 50, D, D, D);
        exam.sealSection(id, 0, exam.keySealOf(id, 0, sponsor, SALT, _keyA()), Q_HASH, "q", R_HASH);
        vm.stopPrank();

        string[] memory a = new string[](2);
        a[0] = "b";
        a[1] = "42";
        bytes32 cm = exam.commitmentOf(id, alice, "a", a, T_HASH);
        vm.prank(alice);
        exam.commit(id, cm);
        vm.warp(t0 + 100);
        vm.prank(sponsor);
        exam.revealKey(id, 0, SALT, _keyA(), "r");
        vm.prank(alice);
        exam.reveal(id, "a", a, T_HASH, "t");
        exam.finalize(id);
        assertEq(_claim(id, alice), STAKE + PRIZE);
        assertEq(_claim(id, sponsor), BOND); // bond back, as setter
        assertEq(usdc.balanceOf(address(exam)), 0);
    }

    function test_tieSplitsPrize_dustGoesToSponsor() public {
        uint256 id = _create(1_000_001, STAKE, BOND);
        _seal(id, 0);
        _seal(id, 1);
        _commit(id, alice, "a", _ans("b", "42", "x"));
        _commit(id, bob, "b", _ans("b", "42", "y"));
        _key(id, 0);
        _key(id, 1);
        _reveal(id, alice, "a", _ans("b", "42", "x"));
        _reveal(id, bob, "b", _ans("b", "42", "y"));
        exam.finalize(id);
        assertEq(_claim(id, alice), STAKE + 500_000);
        assertEq(_claim(id, bob), STAKE + 500_000);
        assertEq(_claim(id, sponsor), 1);
    }

    function test_highestScoreWinsEvenAtZero() public {
        uint256 id = _open();
        _commit(id, alice, "a", _ans("x", "7", "z"));
        _key(id, 0);
        _key(id, 1);
        _reveal(id, alice, "a", _ans("x", "7", "z"));
        exam.finalize(id);
        assertEq(_claim(id, alice), STAKE + PRIZE);
    }

    // ── scoring ──

    function test_numericTolerance() public {
        uint256 id = _open();
        _commit(id, alice, "a", _ans("", "41.5", "")); // on the edge: correct
        _commit(id, bob, "b", _ans("", "42.500000001", "")); // just outside
        _commit(id, carol, "c", _ans("", "forty-two", "")); // not a number
        _key(id, 0);
        _key(id, 1);
        _reveal(id, alice, "a", _ans("", "41.5", ""));
        _reveal(id, bob, "b", _ans("", "42.500000001", ""));
        _reveal(id, carol, "c", _ans("", "forty-two", ""));
        assertEq(exam.getEntry(id, alice).score, 1);
        assertEq(exam.getEntry(id, bob).score, 0);
        assertEq(exam.getEntry(id, carol).score, 0);
    }

    function test_parseNumber() public view {
        (bool ok, int256 v) = exam.parseNumber("42");
        assertTrue(ok);
        assertEq(v, 42e9);
        (ok, v) = exam.parseNumber("-3.5");
        assertTrue(ok);
        assertEq(v, -3.5e9);
        (ok, v) = exam.parseNumber("0.000000001");
        assertTrue(ok);
        assertEq(v, 1);
        (ok, v) = exam.parseNumber("999999999999999999.999999999");
        assertTrue(ok);
        assertEq(v, 999999999999999999999999999);
        string[9] memory bad = ["", "-", ".", "1.", ".5", "1.2.3", "1e5", "0.0000000001", "1234567890123456789"];
        for (uint256 i = 0; i < bad.length; i++) {
            (ok,) = exam.parseNumber(bad[i]);
            assertFalse(ok, bad[i]);
        }
    }

    function test_isCanonical() public view {
        assertTrue(exam.isCanonical("paris"));
        assertTrue(exam.isCanonical("-3.5"));
        assertTrue(exam.isCanonical(""));
        assertTrue(exam.isCanonical("abcdefghijklmnopqrstuvwxyz012345")); // 32
        assertFalse(exam.isCanonical("abcdefghijklmnopqrstuvwxyz0123456")); // 33
        assertFalse(exam.isCanonical("Paris"));
        assertFalse(exam.isCanonical("new york"));
        assertFalse(exam.isCanonical("a,b"));
    }

    // ── a setter can't change their key ──

    function test_revealKey_rejectsChangedAnswer() public {
        uint256 id = _open();
        SealedExam.KeyItem[] memory k = _keyB();
        k[0].accept[0] = "rome";
        vm.warp(t0 + 100);
        vm.prank(setterB);
        vm.expectRevert(SealedExam.KeySealMismatch.selector);
        exam.revealKey(id, 1, SALT, k, "r");
    }

    function test_revealKey_rejectsWidenedTolerance() public {
        uint256 id = _open();
        SealedExam.KeyItem[] memory k = _keyA();
        k[1].tolerance = 100e9;
        vm.warp(t0 + 100);
        vm.prank(setterA);
        vm.expectRevert(SealedExam.KeySealMismatch.selector);
        exam.revealKey(id, 0, SALT, k, "r");
    }

    function test_revealKey_rejectsWrongSalt_andAnotherSectionsKey() public {
        uint256 id = _open();
        // A seal made for one round can't be replayed in another.
        uint256 id2 = _create(PRIZE, STAKE, BOND);
        bytes32 sealFromRound1 = exam.keySealOf(id, 0, setterA, SALT, _keyA());
        vm.prank(setterA);
        exam.sealSection(id2, 0, sealFromRound1, Q_HASH, "q", R_HASH);
        _seal(id2, 1);

        vm.warp(t0 + 100);
        vm.prank(setterA);
        vm.expectRevert(SealedExam.KeySealMismatch.selector);
        exam.revealKey(id, 0, keccak256("other"), _keyA(), "r");
        vm.prank(setterA);
        vm.expectRevert(SealedExam.KeySealMismatch.selector);
        exam.revealKey(id2, 0, SALT, _keyA(), "r");
    }

    function test_revealKey_window_setterOnly_once() public {
        uint256 id = _open();
        vm.prank(setterA);
        vm.expectRevert(SealedExam.WrongPhase.selector); // entries still open
        exam.revealKey(id, 0, SALT, _keyA(), "r");

        vm.warp(t0 + 100);
        vm.prank(setterB); // not this section's setter
        vm.expectRevert(SealedExam.NotSetter.selector);
        exam.revealKey(id, 0, SALT, _keyA(), "r");

        _key(id, 0);
        vm.prank(setterA);
        vm.expectRevert(SealedExam.WrongPhase.selector);
        exam.revealKey(id, 0, SALT, _keyA(), "r");

        vm.warp(t0 + 200);
        vm.prank(setterB);
        vm.expectRevert(SealedExam.WrongPhase.selector); // too late
        exam.revealKey(id, 1, SALT, _keyB(), "r");
    }

    function test_revealKey_rejectsMalformedKeys() public {
        uint256 id = _create(PRIZE, STAKE, BOND);
        SealedExam.KeyItem[] memory k = _keyB();
        k[0].accept[0] = "Paris"; // not canonical
        bytes32 sealB = exam.keySealOf(id, 1, setterB, SALT, k);
        vm.prank(setterB);
        exam.sealSection(id, 1, sealB, Q_HASH, "q", R_HASH);
        SealedExam.KeyItem[] memory k2 = _keyA();
        k2[0].kind = 3; // unknown kind
        bytes32 sealA = exam.keySealOf(id, 0, setterA, SALT, k2);
        vm.prank(setterA);
        exam.sealSection(id, 0, sealA, Q_HASH, "q", R_HASH);

        vm.warp(t0 + 100);
        vm.prank(setterB);
        vm.expectRevert(SealedExam.NotCanonical.selector);
        exam.revealKey(id, 1, SALT, k, "r");
        vm.prank(setterA);
        vm.expectRevert(SealedExam.BadParams.selector);
        exam.revealKey(id, 0, SALT, k2, "r");
    }

    // ── entrants can't change or copy answers ──

    function test_reveal_rejectsChangedAnswers_andChangedTranscript() public {
        uint256 id = _open();
        _commit(id, alice, "a", _ans("a", "41", "rome"));
        _key(id, 0);
        _key(id, 1);
        vm.prank(alice);
        vm.expectRevert(SealedExam.CommitmentMismatch.selector);
        exam.reveal(id, "a", _ans("b", "42", "paris"), T_HASH, "t");
        vm.prank(alice);
        vm.expectRevert(SealedExam.CommitmentMismatch.selector);
        exam.reveal(id, "a", _ans("a", "41", "rome"), keccak256("rewritten"), "t");
    }

    function test_copiedCommitmentIsUseless() public {
        uint256 id = _open();
        string[] memory good = _ans("b", "42", "paris");
        bytes32 c = exam.commitmentOf(id, alice, "a", good, T_HASH);
        vm.prank(alice);
        exam.commit(id, c);
        vm.prank(bob); // bob copies alice's commitment from the mempool
        exam.commit(id, c);
        _key(id, 0);
        _key(id, 1);
        _reveal(id, alice, "a", good);
        vm.prank(bob); // and replays her reveal
        vm.expectRevert(SealedExam.CommitmentMismatch.selector);
        exam.reveal(id, "a", good, T_HASH, "t");
    }

    function test_reveal_rejectsNonCanonicalAnswer() public {
        uint256 id = _open();
        _commit(id, alice, "a", _ans("B", "42", "paris"));
        _key(id, 0);
        _key(id, 1);
        vm.prank(alice);
        vm.expectRevert(SealedExam.NotCanonical.selector);
        exam.reveal(id, "a", _ans("B", "42", "paris"), T_HASH, "t");
    }

    function test_reveal_waitsUntilNoMoreKeysCanOpen() public {
        uint256 id = _open();
        string[] memory a = _ans("b", "42", "paris");
        _commit(id, alice, "a", a);
        _key(id, 0); // B's key could still be opened
        vm.prank(alice);
        vm.expectRevert(SealedExam.WrongPhase.selector);
        exam.reveal(id, "a", a, T_HASH, "t");

        vm.prank(bob);
        vm.expectRevert(SealedExam.WrongPhase.selector);
        exam.reveal(id, "a", a, T_HASH, "t");

        _key(id, 1);
        vm.prank(bob);
        vm.expectRevert(SealedExam.NotCommitted.selector);
        exam.reveal(id, "a", a, T_HASH, "t");
        _reveal(id, alice, "a", a);
        vm.prank(alice);
        vm.expectRevert(SealedExam.AlreadyRevealed.selector);
        exam.reveal(id, "a", a, T_HASH, "t");
    }

    function test_reveal_tooLate() public {
        uint256 id = _open();
        string[] memory a = _ans("b", "42", "paris");
        _commit(id, alice, "a", a);
        _key(id, 0);
        _key(id, 1);
        vm.warp(t0 + 300);
        vm.prank(alice);
        vm.expectRevert(SealedExam.WrongPhase.selector);
        exam.reveal(id, "a", a, T_HASH, "t");
    }

    function test_commit_rules() public {
        uint256 id = _create(PRIZE, STAKE, BOND);
        _seal(id, 0);
        vm.prank(alice);
        vm.expectRevert(SealedExam.WrongPhase.selector); // panel not complete
        exam.commit(id, bytes32(uint256(1)));
        _seal(id, 1);

        vm.prank(sponsor);
        vm.expectRevert(SealedExam.PanelCannotEnter.selector);
        exam.commit(id, bytes32(uint256(1)));
        vm.prank(setterB);
        vm.expectRevert(SealedExam.PanelCannotEnter.selector);
        exam.commit(id, bytes32(uint256(1)));
        vm.prank(alice);
        vm.expectRevert(SealedExam.BadParams.selector);
        exam.commit(id, bytes32(0));

        vm.prank(alice);
        exam.commit(id, bytes32(uint256(1)));
        vm.prank(alice);
        vm.expectRevert(SealedExam.AlreadyCommitted.selector);
        exam.commit(id, bytes32(uint256(2)));

        vm.warp(t0 + 100);
        vm.prank(bob);
        vm.expectRevert(SealedExam.WrongPhase.selector);
        exam.commit(id, bytes32(uint256(1)));
        vm.expectRevert(SealedExam.NoSuchRound.selector);
        exam.commit(99, bytes32(uint256(1)));
    }

    // ── a setter who doesn't open their key ──

    function test_unopenedSection_scoresZero_andBondGoesToWinner() public {
        uint256 id = _open();
        _commit(id, alice, "a", _ans("b", "42", "paris"));
        _commit(id, bob, "b", _ans("a", "42", "paris"));
        _key(id, 0); // setterB never opens

        vm.expectRevert(SealedExam.WrongPhase.selector); // B still has time
        exam.finalize(id);
        vm.warp(t0 + 200);
        _reveal(id, alice, "a", _ans("b", "42", "paris"));
        _reveal(id, bob, "b", _ans("a", "42", "paris"));
        assertEq(exam.getEntry(id, alice).score, 2, "section B counts for nobody");
        assertEq(exam.getEntry(id, bob).score, 1);

        exam.finalize(id);
        assertEq(_claim(id, alice), STAKE + PRIZE + BOND);
        assertEq(_claim(id, bob), STAKE);
        assertEq(_claim(id, setterA), BOND);
        _expectNothing(id, setterB);
        assertEq(usdc.balanceOf(address(exam)), 0);
    }

    function test_noKeyAtAll_prizeAndBondsGoToEntrants() public {
        uint256 id = _create(1_000_001, STAKE, BOND);
        _seal(id, 0);
        _seal(id, 1);
        _commit(id, alice, "a", _ans("b", "42", "paris"));
        _commit(id, bob, "b", _ans("a", "1", "x"));
        vm.warp(t0 + 199);
        vm.expectRevert(SealedExam.WrongPhase.selector);
        exam.finalize(id);
        vm.warp(t0 + 200);
        exam.finalize(id);

        assertEq(_claim(id, alice), STAKE + 1_500_000); // (1_000_001 + 2 bonds) / 2
        assertEq(_claim(id, bob), STAKE + 1_500_000);
        assertEq(_claim(id, sponsor), 1);
        _expectNothing(id, setterA);
        assertEq(usdc.balanceOf(address(exam)), 0);
    }

    // ── other outcomes ──

    function test_nonRevealerForfeitsStakeToWinner() public {
        uint256 id = _open();
        _commit(id, alice, "a", _ans("b", "42", "paris"));
        _commit(id, bob, "b", _ans("a", "1", "x"));
        _key(id, 0);
        _key(id, 1);
        _reveal(id, alice, "a", _ans("b", "42", "paris"));
        vm.expectRevert(SealedExam.WrongPhase.selector); // bob may still reveal
        exam.finalize(id);
        vm.warp(t0 + 300);
        exam.finalize(id);
        assertEq(_claim(id, alice), STAKE + PRIZE + STAKE);
        _expectNothing(id, bob);
    }

    function test_nobodyOpensAnEntry_refunds() public {
        uint256 id = _open();
        _commit(id, alice, "a", _ans("b", "42", "paris"));
        _key(id, 0); // B never opens
        vm.warp(t0 + 300);
        exam.finalize(id);
        assertEq(_claim(id, alice), STAKE);
        assertEq(_claim(id, setterA), BOND);
        assertEq(_claim(id, sponsor), PRIZE + BOND); // B's bond
        _expectNothing(id, setterB);
        assertEq(usdc.balanceOf(address(exam)), 0);
    }

    function test_noEntrants_everyoneRefunded() public {
        uint256 id = _open();
        vm.warp(t0 + 200);
        exam.finalize(id);
        assertEq(_claim(id, sponsor), PRIZE);
        assertEq(_claim(id, setterA), BOND);
        assertEq(_claim(id, setterB), BOND);
        assertEq(usdc.balanceOf(address(exam)), 0);
    }

    function test_cancel_whenPanelIncomplete() public {
        uint256 id = _create(PRIZE, STAKE, BOND);
        _seal(id, 0);
        vm.expectRevert(SealedExam.WrongPhase.selector); // setterB still has time
        exam.cancel(id);
        vm.warp(t0 + 50);
        vm.prank(setterB);
        vm.expectRevert(SealedExam.WrongPhase.selector); // too late to seal
        exam.sealSection(id, 1, bytes32(uint256(1)), Q_HASH, "q", R_HASH);
        exam.cancel(id);
        vm.expectRevert(SealedExam.WrongPhase.selector);
        exam.cancel(id);
        assertEq(_claim(id, sponsor), PRIZE);
        assertEq(_claim(id, setterA), BOND);
        _expectNothing(id, setterB);
        assertEq(usdc.balanceOf(address(exam)), 0);
    }

    function test_cancel_notOnceOpen() public {
        uint256 id = _open();
        vm.warp(t0 + 500);
        vm.expectRevert(SealedExam.WrongPhase.selector);
        exam.cancel(id);
    }

    function test_sealSection_rules() public {
        uint256 id = _create(PRIZE, STAKE, BOND);
        vm.prank(alice);
        vm.expectRevert(SealedExam.NotSetter.selector);
        exam.sealSection(id, 0, bytes32(uint256(1)), Q_HASH, "q", R_HASH);
        vm.startPrank(setterA);
        vm.expectRevert(SealedExam.BadParams.selector);
        exam.sealSection(id, 0, bytes32(0), Q_HASH, "q", R_HASH);
        vm.expectRevert(SealedExam.BadParams.selector);
        exam.sealSection(id, 0, bytes32(uint256(1)), Q_HASH, "", R_HASH);
        vm.expectRevert(SealedExam.BadParams.selector);
        exam.sealSection(id, 5, bytes32(uint256(1)), Q_HASH, "q", R_HASH);
        exam.sealSection(id, 0, bytes32(uint256(1)), Q_HASH, "q", R_HASH);
        vm.expectRevert(SealedExam.WrongPhase.selector);
        exam.sealSection(id, 0, bytes32(uint256(1)), Q_HASH, "q", R_HASH);
        vm.stopPrank();
    }

    function test_claim_rules() public {
        uint256 id = _open();
        _commit(id, alice, "a", _ans("b", "42", "paris"));
        _key(id, 0);
        _key(id, 1);
        _reveal(id, alice, "a", _ans("b", "42", "paris"));
        vm.prank(alice);
        vm.expectRevert(SealedExam.WrongPhase.selector); // not finalised
        exam.claim(id);
        exam.finalize(id);
        vm.expectRevert(SealedExam.WrongPhase.selector);
        exam.finalize(id);
        _claim(id, alice);
        _expectNothing(id, alice);
        _expectNothing(id, carol);
    }

    function test_blockedWinnerDoesNotFreezeOthers() public {
        uint256 id = _open();
        _commit(id, alice, "a", _ans("b", "42", "paris"));
        _commit(id, bob, "b", _ans("b", "1", "x"));
        _key(id, 0);
        _key(id, 1);
        _reveal(id, alice, "a", _ans("b", "42", "paris"));
        _reveal(id, bob, "b", _ans("b", "1", "x"));
        exam.finalize(id);

        usdc.setBlocked(alice, true);
        vm.prank(alice);
        vm.expectRevert(SealedExam.TransferFailed.selector);
        exam.claim(id);
        assertEq(_claim(id, bob), STAKE);
        assertEq(_claim(id, setterA), BOND);
        usdc.setBlocked(alice, false); // her share is still there
        assertEq(_claim(id, alice), STAKE + PRIZE);
    }

    function test_createRound_rejectsBadParams() public {
        address[] memory s = new address[](2);
        s[0] = setterA;
        s[1] = setterB;
        uint16[] memory c = new uint16[](2);
        c[0] = 2;
        c[1] = 1;
        vm.startPrank(sponsor);
        vm.expectRevert(SealedExam.BadParams.selector);
        exam.createRound(0, STAKE, BOND, s, c, t0 + 50, D, D, D);
        vm.expectRevert(SealedExam.BadParams.selector);
        exam.createRound(PRIZE, 0, BOND, s, c, t0 + 50, D, D, D);
        vm.expectRevert(SealedExam.BadParams.selector);
        exam.createRound(PRIZE, STAKE, BOND, s, c, t0, D, D, D);
        vm.expectRevert(SealedExam.BadParams.selector);
        exam.createRound(PRIZE, STAKE, BOND, s, c, t0 + 50, 0, D, D);
        s[1] = setterA; // same setter twice
        vm.expectRevert(SealedExam.BadParams.selector);
        exam.createRound(PRIZE, STAKE, BOND, s, c, t0 + 50, D, D, D);
        s[1] = setterB;
        c[0] = 64; // 65 questions
        vm.expectRevert(SealedExam.BadParams.selector);
        exam.createRound(PRIZE, STAKE, BOND, s, c, t0 + 50, D, D, D);
        c[0] = 0;
        vm.expectRevert(SealedExam.BadParams.selector);
        exam.createRound(PRIZE, STAKE, BOND, s, c, t0 + 50, D, D, D);
        vm.expectRevert(SealedExam.BadParams.selector);
        exam.createRound(PRIZE, STAKE, BOND, new address[](0), new uint16[](0), t0 + 50, D, D, D);
        vm.stopPrank();
    }

    // ── every unit of USDC that goes in comes out, whatever happens ──

    function testFuzz_conservation(uint256 seed, uint96 prize, uint64 stake, uint64 bond, uint8 path) public {
        prize = uint96(bound(prize, 1, 1e12));
        stake = uint64(bound(stake, 1, 1e9));
        bond = uint64(bound(bond, 0, 1e9));
        usdc.mint(sponsor, prize);
        usdc.mint(setterA, bond);
        usdc.mint(setterB, bond);
        uint256 id = _create(prize, stake, bond);
        _seal(id, 0);
        uint256 deposited = uint256(prize) + bond;

        if (path % 5 == 0) {
            // setterB never seals
            vm.warp(t0 + 50);
            exam.cancel(id);
        } else {
            _seal(id, 1);
            deposited += bond;
            string[3] memory q0 = ["b", "a", ""];
            string[3] memory q1 = ["42", "41.7", "7"];
            string[3] memory q2 = ["paris", "rome", ""];
            uint256 n = seed % 7; // 0..6 entrants
            address[] memory who = new address[](n);
            string[][] memory sheets = new string[][](n);
            for (uint256 i = 0; i < n; i++) {
                who[i] = address(uint160(0x1000 + i));
                usdc.mint(who[i], stake);
                vm.prank(who[i]);
                usdc.approve(address(exam), stake);
                uint256 h = uint256(keccak256(abi.encode(seed, i)));
                sheets[i] = _ans(q0[h % 3], q1[(h >> 8) % 3], q2[(h >> 16) % 3]);
                _commit(id, who[i], bytes32(i), sheets[i]);
            }
            deposited += uint256(stake) * n;
            assertEq(usdc.balanceOf(address(exam)), deposited);

            bool openA = path % 5 != 1;
            bool openB = path % 5 >= 3;
            if (openA) _key(id, 0);
            if (openB) _key(id, 1);
            vm.warp(t0 + 200);
            if (openA || openB) {
                for (uint256 i = 0; i < n; i++) {
                    if (uint256(keccak256(abi.encode(seed, i, "r"))) % 4 != 0) {
                        _reveal(id, who[i], bytes32(i), sheets[i]);
                    }
                }
            }
            vm.warp(t0 + 300);
            exam.finalize(id);
            for (uint256 i = 0; i < n; i++) {
                if (exam.claimable(id, who[i]) > 0) _claim(id, who[i]);
            }
        }

        address[3] memory panel = [sponsor, setterA, setterB];
        for (uint256 i = 0; i < 3; i++) {
            if (exam.claimable(id, panel[i]) > 0) _claim(id, panel[i]);
        }
        assertEq(usdc.balanceOf(address(exam)), 0, "USDC left in the contract");
    }
}
