// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {SealedExam} from "../src/SealedExam.sol";

/// The same fixed inputs and expected hashes as test/parity.test.ts. The contract must produce them here and
/// src/core.ts must produce them there, so a change to hashing on either side fails a required check.
/// If you change one file's vectors, change the other's.
contract ParityTest is Test {
    address constant EXAM = 0x5EA1eD0000000000000000000000000000000001;
    SealedExam exam;

    function setUp() public {
        vm.chainId(5042002);
        // The constructor now requires the token address to hold code (F-01); give the fixed USDC address some.
        vm.etch(address(0x3600000000000000000000000000000000000000), hex"00");
        deployCodeTo("SealedExam.sol:SealedExam", abi.encode(address(0x3600000000000000000000000000000000000000)), EXAM);
        exam = SealedExam(EXAM);
    }

    function test_keySeal_vector() public view {
        SealedExam.KeyItem[] memory key = new SealedExam.KeyItem[](2);
        string[] memory accept = new string[](2);
        accept[0] = "b";
        accept[1] = "paris";
        key[0] = SealedExam.KeyItem({kind: 1, accept: accept, value: 0, tolerance: 0});
        key[1] = SealedExam.KeyItem({kind: 2, accept: new string[](0), value: 42_000_000_000, tolerance: 500_000_000});
        bytes32 got = exam.keySealOf(7, 2, address(0xa1), bytes32(uint256(0x1111111111111111111111111111111111111111111111111111111111111111)), key);
        assertEq(got, 0x057b01c405f0b86a5b4222d71739c6f1f0a227bbb90701e813ee6d739a1d0675);
    }

    function test_commitment_vector() public view {
        string[] memory answers = new string[](3);
        answers[0] = "b";
        answers[1] = "42.5";
        answers[2] = "";
        bytes32 got = exam.commitmentOf(
            7,
            address(0xb2),
            bytes32(uint256(0x3333333333333333333333333333333333333333333333333333333333333333)),
            answers,
            bytes32(uint256(0x2222222222222222222222222222222222222222222222222222222222222222))
        );
        assertEq(got, 0x572cd229dcac247ce4effa5161524c8eb734568e449d72b1652b32cb0959533f);
    }

    function test_parseNumber_and_isCanonical_vectors() public view {
        (bool ok, int256 v) = exam.parseNumber("-3.5");
        assertTrue(ok);
        assertEq(v, -3_500_000_000);
        (ok, v) = exam.parseNumber("999999999999999999.999999999");
        assertTrue(ok);
        assertEq(v, 999999999999999999999999999);
        string[11] memory bad = ["", "-", ".", "1.", ".5", "1.2.3", "1e5", "0.0000000001", "1234567890123456789", "+1", " 1"];
        for (uint256 i = 0; i < bad.length; i++) {
            (ok,) = exam.parseNumber(bad[i]);
            assertFalse(ok, bad[i]);
        }
        assertTrue(exam.isCanonical("abcdefghijklmnopqrstuvwxyz012345"));
        assertTrue(exam.isCanonical(""));
        assertFalse(exam.isCanonical("abcdefghijklmnopqrstuvwxyz0123456"));
        assertFalse(exam.isCanonical("Paris"));
        assertFalse(exam.isCanonical("new york"));
    }
}
