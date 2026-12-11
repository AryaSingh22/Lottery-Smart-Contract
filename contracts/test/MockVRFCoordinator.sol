// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {VRFV2PlusClient} from "@chainlink/contracts/src/v0.8/vrf/dev/libraries/VRFV2PlusClient.sol";

interface IRawFulfill {
    function rawFulfillRandomWords(uint256 requestId, uint256[] calldata randomWords) external;
}

/// @dev Test stand-in for the Chainlink VRF v2.5 coordinator. It records requests and
///      lets a test deliver chosen random words, calling the consumer the same way the
///      real coordinator does (with the requested gas limit, not reverting if it fails).
contract MockVRFCoordinator {
    struct Request {
        address consumer;
        uint32 callbackGasLimit;
        uint32 numWords;
    }

    uint256 public nextRequestId = 1;
    mapping(uint256 => Request) public requests;

    event RandomWordsRequested(uint256 indexed requestId, address indexed consumer, bytes32 keyHash, uint256 subId);
    event RandomWordsFulfilled(uint256 indexed requestId, bool success);

    function requestRandomWords(VRFV2PlusClient.RandomWordsRequest calldata req) external returns (uint256 requestId) {
        requestId = nextRequestId++;
        requests[requestId] = Request(msg.sender, req.callbackGasLimit, req.numWords);
        emit RandomWordsRequested(requestId, msg.sender, req.keyHash, req.subId);
    }

    function fulfillRandomWordsWithOverride(uint256 requestId, address consumer, uint256[] calldata words) external {
        Request memory req = requests[requestId];
        require(req.consumer == consumer, "unknown request");
        require(words.length == req.numWords, "wrong word count");
        delete requests[requestId];
        (bool success, ) = consumer.call{gas: req.callbackGasLimit}(
            abi.encodeCall(IRawFulfill.rawFulfillRandomWords, (requestId, words))
        );
        emit RandomWordsFulfilled(requestId, success);
    }
}
