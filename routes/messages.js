const express = require("express");
const router = express.Router();
const messageModel = require("../schemas/messages");
const userModel = require("../schemas/users");
const { checkLogin } = require("../utils/authHandler");

// 1) Get all messages between current user and :userId
router.get("/:userId", checkLogin, async (req, res) => {
  try {
    const currentUserId = req.user._id;
    const otherUserId = req.params.userId;

    if (!otherUserId) return res.status(400).send({ message: "userId is required" });

    const messages = await messageModel
      .find({
        $or: [
          { from: currentUserId, to: otherUserId },
          { from: otherUserId, to: currentUserId },
        ],
      })
      .sort({ createdAt: 1 })
      .populate("from", "username email fullName")
      .populate("to", "username email fullName");

    return res.send(messages);
  } catch (error) {
    return res.status(500).send({ message: error.message });
  }
});

// 2) Post a message from current user to a userId
router.post("/", checkLogin, async (req, res) => {
  try {
    const from = req.user._id;
    const { to, messageContent } = req.body;

    if (!to) return res.status(400).send({ message: "to is required" });
    if (!messageContent || !messageContent.type || !messageContent.text) {
      return res.status(400).send({ message: "messageContent.type and messageContent.text are required" });
    }

    const userExists = await userModel.exists({ _id: to, isDeleted: false });
    if (!userExists) return res.status(404).send({ message: "recipient user not found" });

    if (!["text", "file"].includes(messageContent.type)) {
      return res.status(400).send({ message: "messageContent.type must be 'text' or 'file'" });
    }

    const newMessage = await messageModel.create({
      from,
      to,
      messageContent: {
        type: messageContent.type,
        text: messageContent.text,
      },
    });

    const populated = await messageModel
      .findById(newMessage._id)
      .populate("from", "username email fullName")
      .populate("to", "username email fullName");

    return res.status(201).send(populated);
  } catch (error) {
    return res.status(500).send({ message: error.message });
  }
});

// 3) Get last message per contact (all users that exchanged with current user)
router.get("/", checkLogin, async (req, res) => {
  try {
    const currentUserId = req.user._id;

    const lastMessages = await messageModel.aggregate([
      {
        $match: {
          $or: [{ from: currentUserId }, { to: currentUserId }],
        },
      },
      {
        $project: {
          from: 1,
          to: 1,
          messageContent: 1,
          createdAt: 1,
          partner: {
            $cond: [{ $eq: ["$from", currentUserId] }, "$to", "$from"],
          },
        },
      },
      { $sort: { createdAt: -1 } },
      {
        $group: {
          _id: "$partner",
          message: { $first: "$$ROOT" },
        },
      },
      { $replaceRoot: { newRoot: "$message" } },
    ]);

    // populate from/to to user details
    const ids = [];
    lastMessages.forEach((m) => {
      if (m.from) ids.push(m.from);
      if (m.to) ids.push(m.to);
    });

    const users = await userModel
      .find({ _id: { $in: Array.from(new Set(ids)) } }, "username fullName email")
      .lean();

    const userMap = users.reduce((acc, u) => {
      acc[u._id.toString()] = u;
      return acc;
    }, {});

    const result = lastMessages.map((m) => ({
      ...m,
      from: userMap[m.from.toString()] || m.from,
      to: userMap[m.to.toString()] || m.to,
    }));

    return res.send(result);
  } catch (error) {
    return res.status(500).send({ message: error.message });
  }
});

module.exports = router;