import { Worker, type Job } from "bullmq"
import { queueName } from "../queues/uploadProcessing.queue.js"
import { redisClientQueue } from "../configs/redis.js";
import { v2 as cloudinary, type UploadApiResponse } from "cloudinary";
import { Video } from "../models/video.model.js";

type UploadProcessJobData = {
  videoId: string;
  publicId: string;
};

// Still under improvement.
const uploadProcessWorker = new Worker(queueName, async (job: Job<UploadProcessJobData>) => {
  const { videoId, publicId } = job.data;
  try {
    const { duration } = await cloudinary.uploader.explicit(publicId, {
      resource_type: "video",
      type: "authenticated",
    }) as UploadApiResponse;

    if (!duration) {
      const message = `Failed to retrieve duration for video ${videoId} with publicId ${publicId}`;
      console.error(message);
      throw new Error(message);
    }

    await Video.findByIdAndUpdate(videoId, { duration });
  } catch (error) {
    if (error instanceof Error) {
      console.error(`Error processing video ${videoId}:`, error.message);
      throw error;
    }
  }
}, {
  connection: redisClientQueue,
  autorun: false,
  limiter: {
    max: 5,
    duration: 3000,
  },
});

export { uploadProcessWorker }