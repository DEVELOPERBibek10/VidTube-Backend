import type { mongoId } from "../mongoId.js";

export enum likeableType {
  video = "Video",
  comment = "Comment",
}

export type LikeSchema = {
  likedBy: mongoId;
  likable: mongoId;
  likeableType: likeableType;
};
