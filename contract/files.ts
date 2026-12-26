// The page shows the message of the refusal, and decides by the code only what to do next.
export type FileRefusal =
  | "bot_not_found"
  | "invalid_path"
  | "file_not_in_folder"
  | "file_not_in_folders"
  | "folder_of_removed_bot"
  | "file_of_app"
  | "file_kind_closed"
  | "file_not_found"
  | "not_a_file"
  | "file_too_large"
  | "file_not_shown"
  | "picture_damaged"
  | "picture_too_many_points"
  | "file_unreadable"
  | "file_changed"
  | "folder_gone"
  | "files_busy";

export type FileType = "image/png" | "image/jpeg" | "image/gif" | "image/webp" | "text/plain; charset=utf-8" | "application/pdf";

// The size of a picture as the user sees it, also when the photo is turned. They come before the bytes, so the page can stop the reading.
export const widthHeader = "Picture-Width";
export const heightHeader = "Picture-Height";

// The real path, with encodeURIComponent, and the number of the bot that has the folder. Without the number, the folder is one of the configuration.
export const pathHeader = "File-Path";
export const botHeader = "File-Bot";
