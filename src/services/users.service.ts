import type { Types } from "mongoose";
import { User } from "../models/user.model.js";
import { ApiError } from "../utils/ApiError.js";
import { uploadFile } from "../utils/cloudinary.js";
import mongoose from "mongoose";
import type { UserProfile } from "../types/Services/user.js";

async function updateInfo(userId: string | Types.ObjectId, fullName: string) {
  const updatedUser = await User.findByIdAndUpdate(
    userId,
    {
      $set: {
        fullName,
      },
    },
    { new: true, runValidators: true }
  ).lean();

  if (!updatedUser) {
    throw new ApiError(404, "USER_NOT_FOUND", "User not found");
  }

  return updatedUser;
}

async function updateProfileImage(
  avatarLocalFile: string,
  userId: string | Types.ObjectId,
  publicId: string
) {
  const avatar = await uploadFile(avatarLocalFile, publicId);

  const updatedUser = await User.findByIdAndUpdate(
    userId,
    {
      $set: {
        "avatar.url": avatar.secure_url,
        "avatar.publicId": avatar.public_id,
      },
    },
    { new: true }
  ).lean();

  if (!updatedUser) {
    throw new ApiError(404, "USER_NOT_FOUND", "User not found");
  }

  return updatedUser;
}

async function updateCover(
  coverImageLocalFile: string,
  userId: string | Types.ObjectId,
  publicId: string
) {
  const coverImage = await uploadFile(coverImageLocalFile, publicId);

  const updatedUser = await User.findByIdAndUpdate(
    userId,
    {
      $set: {
        "coverImage.url": coverImage.secure_url,
        "coverImage.publicId": coverImage.public_id,
      },
    },
    { new: true }
  ).lean();

  if (!updatedUser) {
    throw new ApiError(
      404,
      "USER_NOT_FOUND",
      "User does not exist or unauthorized"
    );
  }

  return updatedUser;
}

async function getProfile(
  username: string,
  userId: string | Types.ObjectId
): Promise<UserProfile | null> {
  const channel: UserProfile[] = await User.aggregate([
    {
      $match: { username: username.toLowerCase() },
    },
    {
      $lookup: {
        from: "subscriptions",
        localField: "_id",
        foreignField: "channel",
        as: "subscribers",
      },
    },
    {
      $lookup: {
        from: "subscriptions",
        localField: "_id",
        foreignField: "subscriber",
        as: "subscribedTo",
      },
    },
    {
      $addFields: {
        subscribersCount: {
          $size: "$subscribers",
        },
        channelsSubscribedToCount: {
          $size: "$subscribedTo",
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
        fullName: 1,
        username: 1,
        subscribersCount: 1,
        channelsSubscribedToCount: 1,
        isSubscribed: 1,
        avatar: {
          url: 1,
          publicId: 1,
        },
        coverImage: {
          url: 1,
          publicId: 1,
        },
      },
    },
  ]);

  return channel[0] || null;
}

export { updateInfo, updateProfileImage, updateCover, getProfile };
