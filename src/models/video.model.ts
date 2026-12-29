import mongoose, { Schema } from "mongoose";
import { VideoDeletionStatus, VideoProcessingStatus, type IVideo } from "../types/Model/Video.js";

const videoSchema = new Schema<IVideo>(
  {
    videoFile: {
      url: {
        type: String,
        required: true,
      },
      publicId: {
        type: String,
        required: true,
        unique: true,
      },
    },
    thumbnail: {
      url: {
        type: String,
        required: true,
      },
      publicId: {
        type: String,
        required: true,
        unique: true,
      },
    },
    title: {
      type: String,
      required: true,
    },
    description: {
      type: String,
    },
    views: {
      type: Number,
      default: 0,
    },
    isPublished: {
      type: Boolean,
      default: true,
    },
    owner: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
    duration: {
      type: Number,
      required: function (this: IVideo) {
        return this.processingStatus === VideoProcessingStatus.COMPLETED;
      },
    },
    likes: {
      type: Number,
      default: 0,
    },
    comments: {
      type: Number,
      default: 0,
    },
    deletedAt: {
      type: Date,
      default: null,
    },
    processedAt: {
      type: Date,
      default: Date.now,
    },
    processingStatus: {
      type: String,
      enum: Object.values(VideoProcessingStatus),
      default: VideoProcessingStatus.PENDING,
    },
    deletionStatus: {
      type: String,
      enum: Object.values(VideoDeletionStatus),
      default: VideoDeletionStatus.NOT_DELETED,
    },
    title_embedding: {
      type: [Number],
      default: [],
      select: false,
    },
  },
  { timestamps: true }
);

videoSchema.index({ owner: 1, isPublished: 1 });

export const Video = mongoose.model<IVideo>("Video", videoSchema);
