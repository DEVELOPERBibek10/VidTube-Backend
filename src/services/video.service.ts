import { v2 as cloudinary, type UploadApiResponse } from "cloudinary";
import { ApiError } from "../utils/ApiError.js";
import type {
  VideoUpdate,
  VideoUpload,
  VideoDocument,
  PaginatedVideoDocument,
} from "../types/Services/video.js";
import { deleteVideoFromCloudinary, uploadFile, verifyCloudinaryResponse } from "../utils/cloudinary.js";
import { Video } from "../models/video.model.js";
import mongoose from "mongoose";
import { redisClientCache } from "../configs/redis.js";
import { WatchHistory } from "../models/watchHistory.model.js";
import { paginationHelper } from "../utils/paginationHelper.js";
import type { WatchHistoryDocument } from "../types/Services/watchHistory.js";
import { cleanUpQueue } from "../queues/cleanUp.queue.js";
import { VideoDeletionStatus, VideoProcessingStatus } from "../types/Model/Video.js";
import { uploadProcessingQueue } from "../queues/uploadProcessing.queue.js";
import type { mongoId } from "../types/mongoId.js";

interface VideoExplicitResponse extends UploadApiResponse {
  duration?: number;
}

function getSignature(userId: mongoId) {
  const folder = `vidtube/videos/${String(userId)}`;
  const timestamp = Math.round(new Date().getTime() / 1000);

  const signature = cloudinary.utils.api_sign_request(
    { folder, timestamp },
    process.env.CLOUDINARY_API_SECRET!
  );

  if (signature.length === 0) {
    throw new ApiError(
      500,
      "VIDEO_SIGNATURE_GENERATION_FAILED",
      "Failed to generate the video signature"
    );
  }
  return { signature, timestamp, folder };
}

async function upload(videoDoc: VideoUpload, userId: mongoId) {
  const {
    title,
    description,
    owner,
    isPublished,
    publicId,
    version,
    thumbnailLocalPath,
    signature
  } = videoDoc;

  const isValidSignature = verifyCloudinaryResponse(publicId, version, signature);
  if (!isValidSignature) {
    throw new ApiError(
      401,
      "INVALID_VIDEO_SIGNATURE",
      "The provided video signature is invalid."
    );
  }

  const thumbnail = await uploadFile(thumbnailLocalPath);

  try {
    const { secure_url, public_id, duration } = await cloudinary.uploader.explicit(publicId, {
      resource_type: "video",
      type: "authenticated",
    }) as VideoExplicitResponse;
    const expectedPrefix = `vidtube/videos/${String(userId)}`;
    if (!public_id.startsWith(expectedPrefix)) {
      throw new ApiError(
        400,
        "INVALID_VIDEO_PUBLIC_ID",
        "The provided video public ID is invalid."
      );
    }

    const video = await Video.create({
      title,
      description,
      owner,
      isPublished,
      videoFile: {
        url: secure_url,
        publicId: public_id,
      },
      thumbnail: {
        url: thumbnail.secure_url,
        publicId: thumbnail.public_id,
      },
      processingStatus: duration ? VideoProcessingStatus.COMPLETED : VideoProcessingStatus.PENDING,
      duration: duration && duration,
      processedAt: Date.now(),
    });


    const createdVideo = {
      _id: video._id,
      title: video.title,
      description: video.description,
      isPublished: video.isPublished,
      videoFile: {
        url: video.videoFile.url,
        publicId: video.videoFile.publicId,
      },
      thumbnail: {
        url: video.thumbnail.url,
        publicId: video.thumbnail.publicId,
      },
      duration: video.duration,
    };

    if (video.duration == undefined) {
      await uploadProcessingQueue.add(
        "process-video",
        { videoId: video._id.toString(), publicId: video.videoFile.publicId },
        { jobId: `process-video-${video._id.toString()}` }
      );
    }

    return createdVideo;
  } catch (error: unknown) {
    await deleteVideoFromCloudinary(publicId, thumbnail.public_id).catch(
      (err: unknown) => {
        console.error(
          "Cleanup Error (Cloudinary deletion failed):",
          err instanceof Error || err instanceof ApiError ? err.message : err);
      }
    );

    throw error;
  }
}

async function updateVideoInfo(
  videoId: string,
  owner: mongoId,
  updateData: VideoUpdate
) {
  const { title, description, isPublished } = updateData;

  if (!mongoose.Types.ObjectId.isValid(videoId)) {
    throw new ApiError(
      400,
      "INVALID_VIDEO_ID",
      "The provided video ID is invalid."
    );
  }

  if (title) {
    updateData.title = title;
  }
  if (description) updateData.description = description;

  if ("isPublished" in updateData) updateData.isPublished = isPublished;

  const updatedVideoDetail = await Video.findOneAndUpdate(
    { _id: videoId, owner: owner },
    {
      $set: updateData,
    },
    { new: true }
  );

  if (!updatedVideoDetail || !updatedVideoDetail._id) {
    throw new ApiError(
      404,
      "VIDEO_NOT_FOUND",
      "Video not found or unauthorized"
    );
  }

  return updatedVideoDetail;
}

async function reviseThumbnail(videoId: string, userId: mongoId) {
  const video = await Video.findById(videoId)
    .select("thumbnail.publicId thumbnail.url")
    .lean();

  if (!video) {
    throw new ApiError(
      404,
      "VIDEO_NOT_FOUND",
      "Video not found to update thumbnail."
    );
  }

  const thumbnail = await uploadFile(
    video.thumbnail.url,
    video.thumbnail.publicId
  );

  const updatedVideo = await Video.findOneAndUpdate(
    {
      _id: videoId,
      owner: userId,
    },
    {
      $set: {
        "thumbnail.url": thumbnail.secure_url,
        "thumbnail.publicId": thumbnail.public_id,
      },
    },
    { new: true }
  );

  if (!updatedVideo) {
    throw new ApiError(
      404,
      "VIDEO_NOT_FOUND",
      "Video not found or unauthorized"
    );
  }

  return updatedVideo;
}

async function removeVideo(videoId: string, owner: mongoId): Promise<void> {
  const video = await Video.findOneAndUpdate(
    { _id: videoId, owner, deletedAt: null },
    {
      $set: {
        deletedAt: new Date(),
        deletionStatus: VideoDeletionStatus.PENDING,
      },
    },
    { new: true }
  );

  if (!video) {
    throw new ApiError(
      404,
      "VIDEO_NOT_FOUND",
      "Video not found or unauthorized"
    );
  }

  await cleanUpQueue.add(
    "cascade-video-deletion",
    { deletionId: video._id.toString() },
    { jobId: `cascade-video-deletion-${video._id.toString()}` }
  );
}

async function getVideo(
  videoId: string,
  userId: mongoId
): Promise<VideoDocument> {
  const cacheKey = `video:<${videoId}:${String(userId)}>`;
  const cachedVideo = await redisClientCache.get(cacheKey);
  if (cachedVideo) {
    return JSON.parse(cachedVideo) as VideoDocument;
  }
  const video = await Video.aggregate<VideoDocument>([
    {
      $match: {
        _id: new mongoose.Types.ObjectId(videoId),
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
              avatar: 1,
              subscribers: 1,
            },
          },
        ],
      },
    },
    { $unwind: "$creator" },
    {
      $lookup: {
        from: "subscriptions",
        localField: "owner",
        foreignField: "channel",
        as: "subscribers",
        pipeline: [
          {
            $project: { subscriber: 1 },
          },
        ],
      },
    },
    {
      $addFields: {
        isLiked: {
          $cond: {
            if: {
              $in: [new mongoose.Types.ObjectId(userId), "$likes.likedBy"],
            },
            then: true,
            else: false,
          },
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
        videoFile: 1,
        title: 1,
        description: 1,
        duration: 1,
        views: 1,
        creator: 1,
        likes: 1,
        comments: 1,
        subscribers: 1,
        isLiked: 1,
        isSubscribed: 1,
        createdAt: 1,
      },
    },
  ]);
  const history: WatchHistoryDocument | null = await WatchHistory.findOne({
    user: userId,
    video: videoId,
  });

  if (!video || video.length === 0) {
    throw new ApiError(404, "VIDEO_NOT_FOUND", "Video not found");
  }

  const videoDoc = video[0];
  if (!videoDoc) {
    throw new ApiError(404, "VIDEO_NOT_FOUND", "Video not found");
  }

  const response: VideoDocument = {
    ...videoDoc,
    _id: videoDoc._id,
    watchTime: history ? history.watchTime : null,
  };
  await redisClientCache.set(cacheKey, JSON.stringify(response), "PX", 21600);
  return response;
}

async function getEveryVideo(videoId?: string, userId?: string) {
  const pipeline: mongoose.PipelineStage[] = [];
  const limit = 15;

  if (videoId && userId) {
    pipeline.push({
      $match: {
        isPublished: true,
        owner: new mongoose.Types.ObjectId(userId),
        _id: { $lt: new mongoose.Types.ObjectId(videoId) },
        deletedAt: null,
      },
    });
  } else if (videoId) {
    pipeline.push({
      $match: {
        isPublished: true,
        _id: { $lt: new mongoose.Types.ObjectId(videoId) },
        deletedAt: null,
      },
    });
  } else if (userId) {
    pipeline.push({
      $match: {
        isPublished: true,
        owner: new mongoose.Types.ObjectId(userId),
        deletedAt: null,
      },
    });
  } else {
    pipeline.push({
      $match: {
        isPublished: true,
        deletedAt: null,
      },
    });
  }

  pipeline.push(
    {
      $limit: limit + 1,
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
              username: 1,
              avatar: 1,
            },
          },
        ],
      },
    },
    { $unwind: "$creator" },
    {
      $project: {
        videoFile: 1,
        thumbnail: 1,
        title: 1,
        duration: 1,
        views: 1,
        creator: 1,
        createdAt: 1,
        updatedAt: 1,
      },
    }
  );

  const videos: PaginatedVideoDocument[] = await Video.aggregate(pipeline);

  return paginationHelper<PaginatedVideoDocument>(videos, limit, false);
}

export {
  getSignature,
  upload,
  updateVideoInfo,
  reviseThumbnail,
  removeVideo,
  getVideo,
  getEveryVideo,
};
