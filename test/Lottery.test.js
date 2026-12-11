const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture, time } = require("@nomicfoundation/hardhat-toolbox/network-helpers");

const ONE_ETH = ethers.parseEther("1");
const KEY_HASH = "0x787d74caea10b2b357790d5b5247c2f63d1d91572a9846f780606e4d953677ae";
const CALLBACK_GAS = 500_000;

describe("Lottery", function () {
  async function deployFixture() {
    const [manager, p1, p2, p3, p4, other] = await ethers.getSigners();

    const Mock = await ethers.getContractFactory("VRFCoordinatorV2_5Mock");
    const coordinator = await Mock.deploy(ethers.parseEther("0.1"), 1_000_000_000n, 4_000_000_000_000_000n);

    const tx = await coordinator.createSubscription();
    const receipt = await tx.wait();
    const created = receipt.logs
      .map((log) => {
        try {
          return coordinator.interface.parseLog(log);
        } catch {
          return null;
        }
      })
      .find((parsed) => parsed && parsed.name === "SubscriptionCreated");
    const subId = created.args.subId;
    await coordinator.fundSubscription(subId, ethers.parseEther("100"));

    const Lottery = await ethers.getContractFactory("Lottery");
    const lottery = await Lottery.deploy(await coordinator.getAddress(), subId, KEY_HASH, CALLBACK_GAS);
    const lotteryAddr = await lottery.getAddress();
    await coordinator.addConsumer(subId, lotteryAddr);

    return { coordinator, lottery, lotteryAddr, manager, p1, p2, p3, p4, other };
  }

  async function enterFour(lotteryAddr, players) {
    for (const p of players) {
      await p.sendTransaction({ to: lotteryAddr, value: ONE_ETH });
    }
  }

  async function startDraw(lottery, manager) {
    const tx = await lottery.connect(manager).selectWinner();
    await tx.wait();
    return lottery.lastRequestId();
  }

  describe("Entering", function () {
    it("accepts exactly 1 ETH", async function () {
      const { lottery, lotteryAddr, p1 } = await loadFixture(deployFixture);
      await expect(p1.sendTransaction({ to: lotteryAddr, value: ONE_ETH }))
        .to.emit(lottery, "Entered")
        .withArgs(p1.address);
      expect(await lottery.participantCount()).to.equal(1);
    });

    it("rejects any other amount", async function () {
      const { lottery, lotteryAddr, p1 } = await loadFixture(deployFixture);
      await expect(p1.sendTransaction({ to: lotteryAddr, value: ethers.parseEther("0.5") }))
        .to.be.revertedWithCustomError(lottery, "WrongEntryFee");
    });

    it("works through enter() too", async function () {
      const { lottery, p1 } = await loadFixture(deployFixture);
      await lottery.connect(p1).enter({ value: ONE_ETH });
      expect(await lottery.participants(0)).to.equal(p1.address);
    });
  });

  describe("Drawing", function () {
    it("only lets the manager start a draw", async function () {
      const { lottery, lotteryAddr, p1, p2, p3, p4, other } = await loadFixture(deployFixture);
      await enterFour(lotteryAddr, [p1, p2, p3, p4]);
      await expect(lottery.connect(other).selectWinner())
        .to.be.revertedWithCustomError(lottery, "NotManager");
    });

    it("needs at least 4 players", async function () {
      const { lottery, lotteryAddr, manager, p1, p2, p3 } = await loadFixture(deployFixture);
      await enterFour(lotteryAddr, [p1, p2, p3]);
      await expect(lottery.connect(manager).selectWinner())
        .to.be.revertedWithCustomError(lottery, "NotEnoughPlayers");
    });

    it("closes entries while the random number is pending", async function () {
      const { lottery, lotteryAddr, manager, p1, p2, p3, p4, other } = await loadFixture(deployFixture);
      await enterFour(lotteryAddr, [p1, p2, p3, p4]);
      await expect(lottery.connect(manager).selectWinner()).to.emit(lottery, "DrawRequested");
      expect(await lottery.state()).to.equal(1);
      await expect(other.sendTransaction({ to: lotteryAddr, value: ONE_ETH }))
        .to.be.revertedWithCustomError(lottery, "DrawInProgress");
      await expect(lottery.connect(manager).selectWinner())
        .to.be.revertedWithCustomError(lottery, "DrawInProgress");
    });

    it("pays the player chosen by the VRF answer and resets", async function () {
      const { coordinator, lottery, lotteryAddr, manager, p1, p2, p3, p4 } = await loadFixture(deployFixture);
      await enterFour(lotteryAddr, [p1, p2, p3, p4]);
      const requestId = await startDraw(lottery, manager);

      // Random word 6 -> 6 % 4 = index 2 -> p3
      const before = await ethers.provider.getBalance(p3.address);
      await coordinator.fulfillRandomWordsWithOverride(requestId, lotteryAddr, [6n]);
      const after = await ethers.provider.getBalance(p3.address);

      expect(after - before).to.equal(ethers.parseEther("4"));
      expect(await lottery.lastWinner()).to.equal(p3.address);
      expect(await lottery.participantCount()).to.equal(0);
      expect(await lottery.state()).to.equal(0);
      expect(await ethers.provider.getBalance(lotteryAddr)).to.equal(0);
    });

    it("ignores an answer for a request that isn't the current one", async function () {
      const { coordinator, lottery, lotteryAddr, manager, p1, p2, p3, p4 } = await loadFixture(deployFixture);
      await enterFour(lotteryAddr, [p1, p2, p3, p4]);
      const oldRequest = await startDraw(lottery, manager);

      // VRF never answers; after the timeout the manager asks again
      await time.increase(24 * 60 * 60 + 1);
      const newRequest = await startDraw(lottery, manager);
      expect(newRequest).to.not.equal(oldRequest);

      await coordinator.fulfillRandomWordsWithOverride(oldRequest, lotteryAddr, [1n]);
      expect(await lottery.participantCount()).to.equal(4);
      expect(await lottery.state()).to.equal(1);

      await coordinator.fulfillRandomWordsWithOverride(newRequest, lotteryAddr, [1n]);
      expect(await lottery.lastWinner()).to.equal(p2.address);
      expect(await lottery.state()).to.equal(0);
    });

    it("keeps the prize for a winner that can't receive ETH until they claim it", async function () {
      const { coordinator, lottery, lotteryAddr, manager, p1, p2, p3 } = await loadFixture(deployFixture);
      const Player = await ethers.getContractFactory("RejectingPlayer");
      const player = await Player.deploy();
      const playerAddr = await player.getAddress();

      await player.enter(lotteryAddr, { value: ONE_ETH });
      await enterFour(lotteryAddr, [p1, p2, p3]);
      const requestId = await startDraw(lottery, manager);

      // Random word 0 -> index 0 -> the rejecting contract
      await coordinator.fulfillRandomWordsWithOverride(requestId, lotteryAddr, [0n]);
      expect(await lottery.lastWinner()).to.equal(playerAddr);
      expect(await lottery.unclaimed(playerAddr)).to.equal(ethers.parseEther("4"));
      expect(await lottery.state()).to.equal(0);

      // The next round's pot doesn't include the unclaimed prize
      await enterFour(lotteryAddr, [p1, p2, p3]);
      await p1.sendTransaction({ to: lotteryAddr, value: ONE_ETH });
      const next = await startDraw(lottery, manager);
      const before = await ethers.provider.getBalance(p2.address);
      await coordinator.fulfillRandomWordsWithOverride(next, lotteryAddr, [1n]);
      expect((await ethers.provider.getBalance(p2.address)) - before).to.equal(ethers.parseEther("4"));

      await player.setAccept(true);
      await expect(player.claim(lotteryAddr))
        .to.emit(lottery, "PrizeClaimed")
        .withArgs(playerAddr, ethers.parseEther("4"));
      expect(await ethers.provider.getBalance(playerAddr)).to.equal(ethers.parseEther("4"));
      expect(await lottery.totalUnclaimed()).to.equal(0);
    });

    it("rejects a claim with nothing owed", async function () {
      const { lottery, other } = await loadFixture(deployFixture);
      await expect(lottery.connect(other).claim()).to.be.revertedWithCustomError(lottery, "NothingToClaim");
    });
  });

  describe("Manager", function () {
    it("only accepts random numbers from the coordinator", async function () {
      const { lottery, lotteryAddr, manager, p1, p2, p3, p4 } = await loadFixture(deployFixture);
      await enterFour(lotteryAddr, [p1, p2, p3, p4]);
      const requestId = await startDraw(lottery, manager);
      await expect(lottery.connect(manager).rawFulfillRandomWords(requestId, [0n]))
        .to.be.revertedWithCustomError(lottery, "OnlyCoordinator");
    });


    it("reports the deployer as manager and shows them the balance", async function () {
      const { lottery, lotteryAddr, manager, p1, other } = await loadFixture(deployFixture);
      await p1.sendTransaction({ to: lotteryAddr, value: ONE_ETH });
      expect(await lottery.manager()).to.equal(manager.address);
      expect(await lottery.connect(manager).getBalance()).to.equal(ONE_ETH);
      await expect(lottery.connect(other).getBalance())
        .to.be.revertedWithCustomError(lottery, "NotManager");
    });
  });
});
