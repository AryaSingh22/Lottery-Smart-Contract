// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface ILottery {
    function enter() external payable;
    function claim() external;
}

/// @dev Test helper: a player contract that refuses ETH until told to accept it.
contract RejectingPlayer {
    bool public accept;

    function enter(address lottery) external payable {
        ILottery(lottery).enter{value: msg.value}();
    }

    function setAccept(bool value) external {
        accept = value;
    }

    function claim(address lottery) external {
        ILottery(lottery).claim();
    }

    receive() external payable {
        require(accept, "rejecting");
    }
}
