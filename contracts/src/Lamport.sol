// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @title Lamport
/// @notice Verifies Lamport one-time signatures over keccak256, as produced by src/lamport.ts.
///
/// Security rests only on keccak256 being one-way, so it holds against quantum computers. A key signs one digest,
/// ever; the contract that uses this library must accept at most one signed message per key.
///
/// commitment = keccak256(public[0][0] ‖ public[0][1] ‖ … ‖ public[255][1]), public[j][b] = keccak256(secret[j][b]).
/// Bit j of the digest is bit (255 - j) of it as a big-endian number. revealed[j] = secret[j][bit j];
/// other[j] = public[j][1 - bit j].
library Lamport {
    function verify(bytes32 commitment, bytes32 digest, bytes32[256] calldata revealed, bytes32[256] calldata other)
        internal
        pure
        returns (bool)
    {
        bytes32[512] memory words;
        uint256 d = uint256(digest);
        for (uint256 j = 0; j < 256; j++) {
            bytes32 shown = keccak256(abi.encode(revealed[j]));
            if ((d >> (255 - j)) & 1 == 0) {
                words[2 * j] = shown;
                words[2 * j + 1] = other[j];
            } else {
                words[2 * j] = other[j];
                words[2 * j + 1] = shown;
            }
        }
        return keccak256(abi.encodePacked(words)) == commitment;
    }
}
