import { User } from "../models/user.model.js";
import type {
  ChangePassword,
  DecodedRefreshToken,
  Login,
  Register,
} from "../types/Services/auth.js";
import { ApiError } from "../utils/ApiError.js";
import jwt from "jsonwebtoken";
import { executeTransaction } from "../utils/executeTransaction.js";
import type { mongoId } from "../types/mongoId.js";

async function generateAccessAndRefreshToken(userId: string) {
  const user = await User.findById(userId);

  if (!user) {
    throw new ApiError(404, "USER_NOT_FOUND", "User does not exist.");
  }

  const accessToken = user.generateAccessToken();
  const refreshToken = user.generateRefreshToken();

  user.refreshToken = refreshToken;
  await user.save({ validateBeforeSave: false });

  return { accessToken, refreshToken };
}

async function register(user: Register) {
  const { fullName, email, username, password } = user;

  const existingUser = await User.findOne({
    $or: [{ username: username }, { email: email }],
  });

  if (existingUser) {
    throw new ApiError(
      409,
      "USER_ALREADY_EXISTS",
      "A user with this email or username already exists."
    );
  }

  const createdUser = await User.create({
    fullName,
    email,
    password,
    username,
  });

  return {
    _id: createdUser._id,
    fullName: createdUser.fullName,
    email: createdUser.email,
    username: createdUser.username,
    avatar: createdUser.avatar,
  };
}
async function login(user: Login) {
  const existingUser = await User.findOne({ email: user.email }).select(
    "+password"
  );

  if (!existingUser) {
    throw new ApiError(404, "USER_NOT_FOUND", "User does not exist!");
  }

  const isPasswordValid = await existingUser.isPasswordCorrect(user.password);
  if (!isPasswordValid) {
    throw new ApiError(400, "INVALID_PASSWORD", "Password did not match.");
  }

  const { accessToken, refreshToken } = await generateAccessAndRefreshToken(
    String(existingUser._id)
  );
  const response = {
    _id: existingUser._id,
    fullName: existingUser.fullName,
    email: existingUser.email,
    username: existingUser.username,
    avatar: existingUser.avatar,
  };
  return { user: response, accessToken, refreshToken };
}
async function logout(refreshToken: string) {
  await User.findOneAndUpdate(
    { refreshToken },
    { refreshToken: "" },
    { new: true }
  );
}
async function renewAccessToken(incomingRefreshToken: string) {
  let decodedToken: DecodedRefreshToken;
  try {
    decodedToken = jwt.verify(
      incomingRefreshToken,
      process.env.REFRESH_TOKEN_SECRET!
    ) as DecodedRefreshToken;
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) {
      throw new ApiError(
        401,
        "REFRESH_TOKEN_EXPIRED",
        "Session expired, please login again"
      );
    }

    if (error instanceof jwt.JsonWebTokenError) {
      throw new ApiError(
        401,
        "INVALID_REFRESH_TOKEN",
        "Refresh token is malformed."
      );
    }
    throw error;
  }

  const user = await User.findById(decodedToken._id).select("+refreshToken");

  if (!user) {
    throw new ApiError(404, "USER_NOT_FOUND", "User does not exist.");
  }

  if (incomingRefreshToken !== user.refreshToken) {
    throw new ApiError(
      401,
      "INVALID_REFRESH_TOKEN",
      "Logged out due to invalid credentials!"
    );
  }

  const { accessToken, refreshToken: newRefreshToken } =
    await generateAccessAndRefreshToken(String(user._id));

  return { accessToken, newRefreshToken };
}
async function changePassword(
  userId: mongoId,
  password: ChangePassword
) {
  const user = await User.findById(userId).select("+password");

  const isPasswordCorrect = await user!.isPasswordCorrect(password.oldPassword);

  if (!isPasswordCorrect) {
    throw new ApiError(400, "INVALID_PASSWORD", "Invalid old password");
  }

  user!.password = password.newPassword;
  return await executeTransaction<void>(async (session) => {
    await user!.save({ validateBeforeSave: false, session });
    await User.findByIdAndUpdate(userId, { refreshToken: "" }, { session });
  });
}

export { register, login, logout, renewAccessToken, changePassword };
