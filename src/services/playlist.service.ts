import mongoose from "mongoose";
import { Playlist } from "../models/playlist.model.js";
import { ApiError } from "../utils/ApiError.js";
import { User } from "../models/user.model.js";
import { paginationHelper } from "../utils/paginationHelper.js";
import type { UserPlaylistsAggregationResult } from "../types/Services/playlist.js";

type PlaylistUpdate = {
  name?: string;
  description?: string;
  isPublished?: boolean;
};

async function createPlaylist(
  userId: string,
  name: string,
  description?: string
) {
  const playlist = await Playlist.create({
    owner: userId,
    name,
    description,
  });

  return playlist;
}

async function getUserPlaylists(
  userId: string,
  playlistId?: string,
  sortByDate: "latest" | "oldest" = "latest"
) {
  const pipeline: mongoose.PipelineStage[] = [];
  pipeline.push(
    {
      $match: {
        _id: new mongoose.Types.ObjectId(userId),
      },
    },
    {
      $limit: 11,
    },
    {
      $lookup: {
        from: "playlists",
        localField: "_id",
        foreignField: "owner",
        as: "playlists",
        pipeline: [
          {
            $match: {
              $expr: {
                $cond: [
                  { $neq: ["$owner", new mongoose.Types.ObjectId(userId)] },
                  { $eq: ["$isPublished", true] },
                ]
              },
              _id: playlistId ? { $lt: new mongoose.Types.ObjectId(playlistId) } : { $exists: true },
            },
          },
          {
            $addFields: {
              firstVideo: { $arrayElemAt: ["$videos", 0] }
            }
          },
          {
            $lookup: {
              from: "videos",
              localField: "firstVideo",
              foreignField: "_id",
              as: "firstVideoThumbnail",
              pipeline: [
                {
                  $match: {
                    $expr: {
                      $cond: [
                        { $neq: ["$owner", new mongoose.Types.ObjectId(userId)] },
                        { $eq: ["$isPublished", true] },
                      ]
                    },
                  },
                },
                {
                  $unwind: "firstVideoThumbnail",
                },
                {
                  $project: {
                    _id: 0,
                    thumbnail: {
                      url: 1,
                      publicId: 0,
                    },
                  }
                }
              ]
            },
          },
          {
            $sort: {
              createdAt: sortByDate === "latest" ? -1 : 1,
            }
          },
          {
            $project: {
              _id: 1,
              name: 1,
              description: 1,
              isPublished: 1,
              videosCount: { $size: "$videos" },
              firstVideoThumbnail: 1,
              createdAt: 1,
            }
          }
        ],
      },
    },
    {
      $project: {
        _id: 0,
        playlists: 1,
      },
    }
  );

  const result = await User.aggregate<UserPlaylistsAggregationResult>(pipeline);
  if (!result || result.length === 0) {
    throw new ApiError(
      404,
      "USER_NOT_FOUND",
      "User not found or has no playlists."
    );
  }
  const playlists = (result[0]?.playlists || []).map((playlist) => ({
    ...playlist,
    _id: playlist._id.toString(),
  }));
  return paginationHelper(playlists, 10, false);
}

async function getPlaylistById(userId: string, playlistId: string) {
  const playlist = await Playlist.findOne({ _id: playlistId, owner: userId });

  if (!playlist) {
    throw new ApiError(
      404,
      "PLAYLIST_NOT_FOUND",
      "Playlist not found or you are not the owner."
    );
  }

  return playlist;
}

async function updatePlaylist(
  userId: string,
  playlistId: string,
  updateData: PlaylistUpdate
) {
  const playlist = await Playlist.findOneAndUpdate(
    { _id: playlistId, owner: userId },
    { $set: updateData },
    { new: true, runValidators: true }
  );

  if (!playlist) {
    throw new ApiError(
      404,
      "PLAYLIST_NOT_FOUND",
      "Playlist not found or you are not the owner."
    );
  }

  return playlist;
}

async function deletePlaylist(userId: string, playlistId: string) {
  const playlist = await Playlist.findOneAndDelete({
    _id: playlistId,
    owner: userId,
  });

  if (!playlist) {
    throw new ApiError(
      404,
      "PLAYLIST_NOT_FOUND",
      "Playlist not found or you are not the owner."
    );
  }

  return { success: true };
}

async function addVideoToPlaylist(
  userId: string,
  playlistId: string,
  videoId: string
) {
  const playlist = await Playlist.findOneAndUpdate(
    { _id: playlistId, owner: userId, isPublished: true },
    { $addToSet: { videos: videoId } },
    { new: true }
  );

  if (!playlist) {
    throw new ApiError(
      404,
      "PLAYLIST_NOT_FOUND",
      "Playlist not found or you are not the owner."
    );
  }

  return playlist;
}

async function removeVideoFromPlaylist(
  userId: string,
  playlistId: string,
  videoId: string
) {
  const playlist = await Playlist.findOneAndUpdate(
    { _id: playlistId, owner: userId, isPublished: true },
    { $pull: { videos: videoId } },
    { new: true }
  );

  if (!playlist) {
    throw new ApiError(
      404,
      "PLAYLIST_NOT_FOUND",
      "Playlist not found or you are not the owner."
    );
  }

  return playlist;
}

export {
  createPlaylist,
  getUserPlaylists,
  getPlaylistById,
  updatePlaylist,
  deletePlaylist,
  addVideoToPlaylist,
  removeVideoFromPlaylist,
};
