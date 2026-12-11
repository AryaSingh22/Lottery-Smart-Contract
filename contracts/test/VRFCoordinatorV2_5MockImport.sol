// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

// Pulls Chainlink's VRF coordinator mock into the build so tests can deploy it.
import {VRFCoordinatorV2_5Mock} from "@chainlink/contracts/src/v0.8/vrf/mocks/VRFCoordinatorV2_5Mock.sol";
