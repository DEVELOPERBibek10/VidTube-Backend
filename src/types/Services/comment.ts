import type { mongoId } from "../mongoId.js";

export type CreateComment = {
  content: string;
  video: mongoId;
  parentId?: mongoId;
  owner: mongoId;
};

export type UpdateComment = {
  content: string;
};

export type GetAllCommentsBase = {
  userId: mongoId;
  videoId: mongoId;
  cursor: string | null; // The cursor is the ID of the last comment fetched in the previous request
  parentId?: string;
};

export type GetAllComments = GetAllCommentsBase;
