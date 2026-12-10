import { type NewStoryItem, storyApi } from "@/entities/story";

import { uploadFile } from "@/shared/api";

import { fileToImageUpload } from "../lib/story-image";

// Длинная сторона фото истории. Было 1080 — вертикальное фото 1080×1920 ужималось до
// 608×1080 и выглядело мыльным; 2160 — полное качество для экрана телефона.
const MAX_STORY_DIMENSION = 2160;
const MAX_STORY_BYTES = 3 * 1024 ** 3; // история — до 3 ГБ

// История канала — как в editChatDialog.js: фото ужимается до 1080.
const MAX_CHANNEL_STORY_DIMENSION = 1080;

type Hooks = {
  /** Фото — через редактор: File (правленый или исходный) или null — это фото пропустить. */
  edit: (file: File) => Promise<{ file: File; sound?: File } | null>;
  progress: (text: string) => void;
  /** История канала, а не своя. */
  channelId?: string;
  /** Вложения из меню скрепки, добавленные к этой же истории. */
  attachments?: NewStoryItem[];
};

/**
 * Выложить историю из выбранных файлов (postStory в storiesBar.js): фото — через редактор,
 * видео — как есть (сервер обработает его в фоне), всё одной историей. false — нечего выкладывать.
 */
export async function postStory(files: File[], { edit, progress, channelId, attachments = [] }: Hooks) {
  const items: NewStoryItem[] = [];
  for (const [i, file] of files.entries()) {
    const isVideo = file.type.startsWith("video/");
    if (file.size > MAX_STORY_BYTES) throw new Error(`«${file.name}» больше 3 ГБ — для истории выберите файл поменьше`);
    let upload = file;
    progress(`${isVideo ? "Открываем видео" : "Редактируем"} ${i + 1} из ${files.length}…`);
    const edited = await edit(file);
    if (!edited) continue;
    if (!isVideo) upload = edited.file === file ? await fileToImageUpload(file, channelId ? MAX_CHANNEL_STORY_DIMENSION : MAX_STORY_DIMENSION) : edited.file;
    if (edited.sound) {
      progress(`Загружаем звук ${i + 1} из ${files.length}…`);
      const sound = await uploadFile(edited.sound, "story-audio");
      const media = await uploadFile(upload, isVideo ? "video" : "image");
      items.push({ kind: isVideo ? "video" : "image", url: media.url, audioUrl: sound.url });
      continue;
    }
    progress(`Загружаем ${i + 1} из ${files.length}…`);
    const { url } = await uploadFile(upload, isVideo ? "video" : "image");
    items.push({ kind: isVideo ? "video" : "image", url });
  }
  // Отмена редактора отменяет публикацию этой истории целиком. Не отправляем
  // оставшиеся вложения отдельно после того, как пользователь нажал «Отмена».
  if (!items.length) return false;
  const allItems = [...items, ...attachments];
  await (channelId ? storyApi.postToChannel(channelId, allItems) : storyApi.post(allItems));
  return true;
}

/** Текстовая история: готовая картинка из редактора — как обычное фото одной историей. */
export async function postTextStory(image: File, sound?: File, attachments: NewStoryItem[] = []) {
  const { url } = await uploadFile(image, "image");
  if (!sound) {
    await storyApi.post([{ kind: "image", url }, ...attachments]);
    return;
  }
  const audio = await uploadFile(sound, "story-audio");
  await storyApi.post([{ kind: "image", url, audioUrl: audio.url }, ...attachments]);
}
