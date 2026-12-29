import { Queue } from "bullmq";
import { config } from "../configs/queue.js";

const queueName = "uploadProcessingQueue";

const uploadProcessingQueue = new Queue(queueName, config);

export { uploadProcessingQueue, queueName };
