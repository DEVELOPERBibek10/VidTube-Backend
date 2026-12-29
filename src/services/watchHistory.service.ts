import { WatchHistory } from "../models/watchHistory.model.js";
import mongoose from "mongoose";
import { paginationHelper } from "../utils/paginationHelper.js";
import type { mongoId } from "../types/mongoId.js";

async function createHistory(
  userId: mongoId,
  videoId: string,
  watchTime: number
) {
  await WatchHistory.findOneAndUpdate(
    { user: userId, video: videoId },
    { $set: { watchTime, watchedAt: Date.now() } },
    { upsert: true, new: true, runValidators: true }
  );
}

async function getWatchHistory(userId: mongoId, historyId?: string | null) {
  const pipeline: mongoose.PipelineStage[] = [];
  const limit = 15;

  if (historyId) {
    pipeline.push({
      $match: {
        user: new mongoose.Types.ObjectId(userId),
        _id: { $lt: new mongoose.Types.ObjectId(historyId) },
      },
    });
  } else {
    pipeline.push({
      $match: {
        user: new mongoose.Types.ObjectId(userId),
      },
    });
  }

  pipeline.push(
    {
      $sort: { watchedAt: -1 },
    },
    { $limit: limit + 1 },
    {
      $lookup: {
        from: "videos",
        localField: "video",
        foreignField: "_id",
        as: "videos",
        pipeline: [
          { $match: { isPublished: true, deletedAt: null } },
          {
            $lookup: {
              from: "users",
              localField: "owner",
              as: "owner",
              foreignField: "_id",
              pipeline: [
                {
                  $project: {
                    _id: 0,
                    avatar: 1,
                    username: 1,
                  },
                },
              ],
            },
          },
          {
            $addFields: {
              owner: { $first: "$owner" },
            },
          },
          {
            $project: {
              title: 1,
              duration: 1,
              views: 1,
              videoFile: 1,
              thumbnail: 1,
              owner: 1,
              watchTime: 1,
              watchedAt: 1,
            },
          },
        ],
      },
    }
  );
  const history = await WatchHistory.aggregate(pipeline);

  return paginationHelper(history, limit, false);
}

async function deleteHistory(userId: mongoId, historyId: string) {
  await WatchHistory.findOneAndDelete({ _id: historyId, user: userId });
}

export { createHistory, getWatchHistory, deleteHistory };
