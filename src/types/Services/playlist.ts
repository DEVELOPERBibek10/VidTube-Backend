import type { mongoId } from "../mongoId.js";

export interface PlaylistAggregationResult {
  _id: mongoId;
  name: string;
  description?: string;
  isPublished: boolean;
  videosCount: number;
  firstVideoThumbnail: {
    thumbnail: {
      url: string;
    };
  };
  createdAt: Date;
}

export interface UserPlaylistsAggregationResult {
  playlists: PlaylistAggregationResult[];
}
