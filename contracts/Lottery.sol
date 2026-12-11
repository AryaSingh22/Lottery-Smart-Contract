// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IVRFCoordinatorV2Plus} from "@chainlink/contracts/src/v0.8/vrf/dev/interfaces/IVRFCoordinatorV2Plus.sol";
import {VRFV2PlusClient} from "@chainlink/contracts/src/v0.8/vrf/dev/libraries/VRFV2PlusClient.sol";

/// @title Lottery
/// @notice Players enter by sending exactly 1 ETH. The manager starts a draw, and the
///         winner is picked with Chainlink VRF, so nobody (not the manager, not a
///         validator) can predict or steer the result.
/// @dev The coordinator address is fixed at deploy time on purpose. Chainlink's
///      VRFConsumerBaseV2Plus lets the owner swap the coordinator, which would let the
///      manager point it at their own contract and pick the winner.
contract Lottery {
    uint256 public constant ENTRY_FEE = 1 ether;
    uint256 public constant MIN_PLAYERS = 4;
    uint16 public constant REQUEST_CONFIRMATIONS = 3;
    /// @notice Gas given to the winner's address when paying out. If the payout fails
    ///         (for example a contract that rejects ETH), the prize waits in `unclaimed`.
    uint256 public constant PAYOUT_GAS = 50_000;
    /// @notice If VRF hasn't answered after this long, the manager can request again.
    uint256 public constant DRAW_TIMEOUT = 1 days;

    enum State {
        OPEN,
        DRAWING
    }

    address public immutable manager;
    IVRFCoordinatorV2Plus public immutable vrfCoordinator;

    State public state;
    address payable[] public participants;

    uint256 public immutable subscriptionId;
    bytes32 public immutable keyHash;
    uint32 public callbackGasLimit;

    uint256 public lastRequestId;
    uint256 public drawRequestedAt;
    address public lastWinner;

    mapping(address => uint256) public unclaimed;
    uint256 public totalUnclaimed;

    event Entered(address indexed player);
    event DrawRequested(uint256 indexed requestId, uint256 players);
    event WinnerPicked(uint256 indexed requestId, address indexed winner, uint256 prize, bool paid);
    event PrizeClaimed(address indexed winner, uint256 amount);
    event CallbackGasLimitUpdated(uint32 gasLimit);

    error NotManager();
    error OnlyCoordinator();
    error ZeroAddress();
    error WrongEntryFee();
    error DrawInProgress();
    error NotEnoughPlayers();
    error NothingToClaim();
    error TransferFailed();

    constructor(
        address _vrfCoordinator,
        uint256 _subscriptionId,
        bytes32 _keyHash,
        uint32 _callbackGasLimit
    ) {
        if (_vrfCoordinator == address(0)) revert ZeroAddress();
        manager = msg.sender;
        vrfCoordinator = IVRFCoordinatorV2Plus(_vrfCoordinator);
        subscriptionId = _subscriptionId;
        keyHash = _keyHash;
        callbackGasLimit = _callbackGasLimit;
    }

    receive() external payable {
        _enter();
    }

    function enter() external payable {
        _enter();
    }

    function _enter() internal {
        if (msg.value != ENTRY_FEE) revert WrongEntryFee();
        if (state != State.OPEN) revert DrawInProgress();
        participants.push(payable(msg.sender));
        emit Entered(msg.sender);
    }

    modifier onlyManager() {
        if (msg.sender != manager) revert NotManager();
        _;
    }

    function getBalance() external view onlyManager returns (uint256) {
        return address(this).balance;
    }

    function participantCount() external view returns (uint256) {
        return participants.length;
    }

    /// @notice Starts a draw by asking Chainlink VRF for a random number. Entries close
    ///         until the answer arrives. If VRF hasn't answered within DRAW_TIMEOUT,
    ///         calling this again sends a fresh request.
    function selectWinner() external onlyManager returns (uint256 requestId) {
        if (state == State.DRAWING && block.timestamp < drawRequestedAt + DRAW_TIMEOUT) {
            revert DrawInProgress();
        }
        if (participants.length < MIN_PLAYERS) revert NotEnoughPlayers();

        state = State.DRAWING;
        drawRequestedAt = block.timestamp;

        requestId = vrfCoordinator.requestRandomWords(
            VRFV2PlusClient.RandomWordsRequest({
                keyHash: keyHash,
                subId: subscriptionId,
                requestConfirmations: REQUEST_CONFIRMATIONS,
                callbackGasLimit: callbackGasLimit,
                numWords: 1,
                extraArgs: VRFV2PlusClient._argsToBytes(VRFV2PlusClient.ExtraArgsV1({nativePayment: false}))
            })
        );
        lastRequestId = requestId;
        emit DrawRequested(requestId, participants.length);
    }

    function setCallbackGasLimit(uint32 gasLimit) external onlyManager {
        callbackGasLimit = gasLimit;
        emit CallbackGasLimitUpdated(gasLimit);
    }

    /// @notice A winner whose payout failed collects the prize here.
    function claim() external {
        uint256 amount = unclaimed[msg.sender];
        if (amount == 0) revert NothingToClaim();
        unclaimed[msg.sender] = 0;
        totalUnclaimed -= amount;
        (bool ok, ) = payable(msg.sender).call{value: amount}("");
        if (!ok) revert TransferFailed();
        emit PrizeClaimed(msg.sender, amount);
    }

    /// @notice Called by the VRF coordinator with the random number.
    function rawFulfillRandomWords(uint256 requestId, uint256[] calldata randomWords) external {
        if (msg.sender != address(vrfCoordinator)) revert OnlyCoordinator();
        _fulfillRandomWords(requestId, randomWords);
    }

    /// @dev Must not revert, or the draw would be stuck.
    function _fulfillRandomWords(uint256 requestId, uint256[] calldata randomWords) internal {
        // Ignore answers to an older request that was replaced after a timeout
        if (state != State.DRAWING || requestId != lastRequestId) return;

        uint256 count = participants.length;
        address payable winner = participants[randomWords[0] % count];
        uint256 prize = address(this).balance - totalUnclaimed;

        delete participants;
        state = State.OPEN;
        lastWinner = winner;

        (bool paid, ) = winner.call{value: prize, gas: PAYOUT_GAS}("");
        if (!paid) {
            unclaimed[winner] += prize;
            totalUnclaimed += prize;
        }
        emit WinnerPicked(requestId, winner, prize, paid);
    }
}
