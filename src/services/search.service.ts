import { Types } from "mongoose";
import { User } from "../models/user.model.js";
import mongoose from "mongoose";
import getVectorEmbedding from "../utils/vectorEmbedding.js";
import { Video } from "../models/video.model.js";
import { ApiError } from "../utils/ApiError.js";
import { redisClientCache } from "../configs/redis.js";
import { paginationHelper } from "../utils/paginationHelper.js";
import type {
  UserSearchResult,
  VideoSearchResult,
} from "../types/Services/search.js";
import type { mongoId } from "../types/mongoId.js";
import { VideoProcessingStatus } from "../types/Model/Video.js";

async function getSearchedVideos(videoIds: string[]) {
  const videos: VideoSearchResult[] = await Video.aggregate([
    {
      $match: {
        _id: { $in: videoIds.map((id) => new Types.ObjectId(id)) },
        isPublished: true,
        deletedAt: null,
      },
    },
    {
      $lookup: {
        from: "users",
        localField: "owner",
        foreignField: "_id",
        as: "creator",
        pipeline: [
          {
            $project: {
              _id: 0,
              username: 1,
              avatar: {
                url: 1,
                publicId: 1,
              },
            },
          },
        ],
      },
    },
    {
      $unwind: {
        path: "$creator",
      },
    },
    {
      $project: {
        _id: 1,
        title: 1,
        description: 1,
        duration: 1,
        views: 1,
        videoFile: 1,
        thumbnail: 1,
        creator: 1,
        createdAt: 1,
      },
    },
  ]);
  if (videos && videos.length === 0) {
    return [];
  }
  const cpyVideos = new Map<string, VideoSearchResult>();
  for (const video of videos) {
    cpyVideos.set(String(video._id), video);
  }
  const response = videoIds
    .map((id) => cpyVideos.get(id))
    .filter((video): video is VideoSearchResult => video !== undefined);

  return response;
}
async function userSuggestions(username: string): Promise<string[]> {
  const users: Array<{ username: string; score: number }> =
    await User.aggregate([
      {
        $search: {
          index: "UserSearch",
          autocomplete: {
            query: username,
            path: "username",
            tokenOrder: "sequential",
            fuzzy: {
              maxEdits: 2,
            },
          },
        },
      },
      {
        $project: {
          _id: 0,
          username: 1,
          score: { $meta: "searchScore" },
        },
      },
      { $limit: 10 },
    ]);

  const results = users.length !== 0 ? users.map((res) => res.username) : [];

  return results;
}

async function userSearch(
  userId: mongoId,
  username?: string,
  pageToken?: string
) {
  const limit = 15;
  const result = await User.aggregate([
    {
      $search: {
        index: "UserSearch",
        text: {
          query: username,
          path: "username",
        },
        searchAfter: pageToken,
      },
    },
    {
      $limit: limit + 1,
    },
    {
      $lookup: {
        from: "subcriptions",
        localField: "_id",
        foreignField: "channel",
        as: "subscribers",
      },
    },
    {
      $addFields: {
        subscriberCount: {
          $size: "$subscribers",
        },
        isSubscribed: {
          $cond: {
            if: {
              $in: [
                new mongoose.Types.ObjectId(userId),
                "$subscribers.subscriber",
              ],
            },
            then: true,
            else: false,
          },
        },
      },
    },
    {
      $project: {
        _id: 0,
        username: 1,
        avatar: {
          url: 1,
        },
        subscriberCount: 1,
        isSubscribed: 1,
        paginationToken: { $meta: "searchSequenceToken" },
        score: { $meta: "searchScore" },
      },
    },
  ]);
  return paginationHelper<UserSearchResult>(
    result as UserSearchResult[],
    limit,
    true
  );
}

async function videoTitleSuggestions(title: string): Promise<string[]> {
  const videos = await Video.aggregate<{ title: string; score: number }>([
    {
      $search: {
        index: "title_index",
        compound: {
          must: [
            {
              autocomplete: {
                query: title,
                path: "title",
                tokenOrder: "sequential",
                fuzzy: {
                  maxEdits: 1,
                  prefixLength: 1,
                },
              },
            },
          ],
          filter: [
            { equals: { path: "isPublished", value: true } },
            {
              equals: {
                path: "processingStatus",
                value: VideoProcessingStatus.COMPLETED,
              },
            },
          ],
          mustNot: [{ exists: { path: "deletedAt" } }],
        },
      },
    },
    { $limit: 10 },
    {
      $project: {
        _id: 0,
        title: 1,
        score: { $meta: "searchScore" },
      },
    },
  ]);

  const results = videos.length !== 0 ? videos.map((res) => res.title) : [];

  return results;
}

async function videoSearch(
  searchQuery: string,
  searchHash: string,
  page = 1
): Promise<{
  res: VideoSearchResult[];
  hasNextPage: boolean;
}> {
  const searchKey = `search:<${searchHash}>`;
  const start = (page - 1) * 20;
  const end = start + 19;
  let videoIds: string[];
  videoIds = await redisClientCache.lrange(searchKey, start, end);

  if (videoIds.length === 0 && page === 1) {
    try {
      const videoEmbeddig = await getVectorEmbedding(searchQuery);
      const videos: Array<{ _id: string }> = await Video.aggregate([
        {
          $vectorSearch: {
            index: "video_title_index",
            path: "title_embedding",
            queryVector: videoEmbeddig,
            numCandidates: 60 * 10,
            limit: 60,
            filter: { isPublished: { $eq: true }, deletedAt: { $eq: null } },
          },
        },

        {
          $project: {
            _id: 1,
          },
        },
      ]);
      if (videos && videos.length === 0) {
        return {
          res: [],
          hasNextPage: false,
        };
      }
      videoIds = videos.map((video) => String(video._id));
      const multi = redisClientCache
        .multi()
        .del(searchKey)
        .rpush(searchKey, ...videoIds)
        .expire(searchKey, 600);

      const result = await multi.exec();

      result?.forEach(([err], index) => {
        if (err) {
          console.error(
            `Redis pipeline command ${index} failed: ${err.message}`
          );
          throw new ApiError(
            500,
            "SEARCH_FAILED",
            "Unable to process search results at the moment. Please try again later."
          );
        }
      });
      videoIds = await redisClientCache.lrange(searchKey, start, end + 1);
    } catch (error) {
      if (error instanceof ApiError) {
        throw error;
      }
      console.error("Error during video search:", error);
      throw new ApiError(
        500,
        "SEARCH_FAILED",
        "Unable to process search results at the moment. Please try again later."
      );
    }
  } else if (videoIds.length === 0 && page > 1 && page <= 3) {
    throw new ApiError(
      409,
      "SEARCH_CONTEXT_EXPIRED",
      "No more results available for the given search query."
    );
  } else if (videoIds.length === 0 && page > 3) {
    return {
      res: [],
      hasNextPage: false,
    };
  }
  const response = await getSearchedVideos(videoIds);
  return {
    res: response,
    hasNextPage: videoIds.length > 20,
  };
}

export { userSuggestions, userSearch, videoTitleSuggestions, videoSearch };
