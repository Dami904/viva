// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {Lamport} from "../src/Lamport.sol";

/// Exposes the library so calldata arrays can be passed to it.
contract LamportHarness {
    function verify(bytes32 commitment, bytes32 digest, bytes32[256] calldata revealed, bytes32[256] calldata other)
        external
        pure
        returns (bool)
    {
        return Lamport.verify(commitment, digest, revealed, other);
    }
}

/// Key derivation and signing are repeated here independently of src/lamport.ts, and the shared vector must match
/// test/lamport.test.ts. Change both together.
contract LamportTest is Test {
    bytes32 constant TAG = keccak256("viva-lamport-1");
    LamportHarness h;

    function setUp() public {
        h = new LamportHarness();
    }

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

    function test_vector_matches_typescript() public pure {
        assertEq(TAG, 0xb821afbb5dbb78df522cde0f85a6ee600fa0a6d5beb1fb96aa615bd588781d47);
        assertEq(
            _commitment(bytes32(uint256(0x1111111111111111111111111111111111111111111111111111111111111111)), bytes32(uint256(0x2222222222222222222222222222222222222222222222222222222222222222))),
            0x1165555630ef6c881335c19dc7a918de695552bce57615843f4d32296f7b41a2
        );
    }

    function test_valid_signature_verifies() public view {
        bytes32 seed = keccak256("seed");
        bytes32 label = keccak256("round-3");
        bytes32 digest = keccak256("result");
        (bytes32[256] memory r, bytes32[256] memory o) = _sign(seed, label, digest);
        assertTrue(h.verify(_commitment(seed, label), digest, r, o));
    }

    function testFuzz_signature_binds_digest_and_key(bytes32 seed, bytes32 digest, bytes32 otherDigest, uint8 j)
        public
        view
    {
        vm.assume(digest != otherDigest);
        bytes32 label = keccak256("round");
        bytes32 c = _commitment(seed, label);
        (bytes32[256] memory r, bytes32[256] memory o) = _sign(seed, label, digest);
        assertTrue(h.verify(c, digest, r, o));
        assertFalse(h.verify(c, otherDigest, r, o));
        assertFalse(h.verify(_commitment(seed, keccak256("another round")), digest, r, o));
        r[j] = bytes32(uint256(r[j]) ^ 1);
        assertFalse(h.verify(c, digest, r, o));
    }

    function test_edited_other_half_fails() public view {
        bytes32 seed = keccak256("seed");
        bytes32 label = keccak256("round-3");
        bytes32 digest = keccak256("result");
        (bytes32[256] memory r, bytes32[256] memory o) = _sign(seed, label, digest);
        o[200] = bytes32(0);
        assertFalse(h.verify(_commitment(seed, label), digest, r, o));
    }

    /// Calldata is 16 KiB per signature; keep an eye on what one verification costs.
    function test_gas_of_one_verification() public view {
        bytes32 seed = keccak256("seed");
        bytes32 label = keccak256("round-3");
        bytes32 digest = keccak256("result");
        bytes32 c = _commitment(seed, label);
        (bytes32[256] memory r, bytes32[256] memory o) = _sign(seed, label, digest);
        uint256 before = gasleft();
        assertTrue(h.verify(c, digest, r, o));
        uint256 used = before - gasleft();
        assertLt(used, 400_000);
    }
}
