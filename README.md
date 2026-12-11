# 🎲 Blockchain Lottery Smart Contract

This repository contains a simple **Lottery DApp** smart contract written in Solidity. It demonstrates the basic working of a decentralized lottery system on the Ethereum blockchain.

## 🔧 Features

- 📥 Anyone can enter the lottery by sending exactly **1 ETH**
- 🔐 Only the **manager** (deployer) can:
  - View the contract balance
  - Select the winner
- 🎰 Winner is selected with **Chainlink VRF**, so nobody can predict or steer the result
- 💸 The whole pot goes to the winner (if the payout fails, the winner can `claim()` it later)
- ♻️ Lottery resets after each round

## 🚀 Tech Stack

- **Solidity** (v0.8.x compatible)
- **Remix IDE** for compilation and deployment
- **MetaMask** (optional for testing with injected Web3)

## 🧠 Concepts Demonstrated

- `receive()` function for direct ETH transfers
- Access control using `require`
- Verifiable randomness with Chainlink VRF v2.5
- Ether transfers and resetting dynamic arrays
- Basic smart contract structure

## ⚠️ Disclaimer

> This project is for **educational purposes only**. The randomness method used is **not secure** for real-world applications. Do not use in production without proper security audits and integration of trusted randomness (e.g., Chainlink VRF).

## 🎲 How the draw works

1. Players send exactly 1 ETH to the contract (or call `enter()`).
2. Once there are at least 4 players, the manager calls `selectWinner()`. This asks Chainlink VRF for a random number and closes entries until it arrives.
3. Chainlink calls back with the number, the contract picks the winner, pays them and opens the next round.

If VRF doesn't answer within a day, the manager can call `selectWinner()` again.

### Deploying

The constructor takes the VRF coordinator address, your VRF subscription id, the key hash (gas lane) and a callback gas limit (300000 is plenty). Create and fund a subscription at vrf.chain.link, then add the deployed lottery as a consumer. The coordinator address and key hash for each network are in Chainlink's VRF docs.

## 📂 Files

- `contracts/Lottery.sol` – Main Solidity contract
- `test/Lottery.test.js` – Hardhat tests (run with `npm install && npx hardhat test`)

## 📌 Next Improvements (WIP Ideas)

- Frontend with React + Web3.js or Ethers.js
- Participant limit customization
- Gas optimization
## 🎯 Lottery Smart Contract Demo

### 🔧 Contract Deployment
![Deployment Screenshot](assets/deployment.png)

### 💻 Contract Interaction in Remix
![Execution Screenshot](assets/contract_run.png)
---

Feel free to clone, fork, or suggest improvements. Happy building! 💻
