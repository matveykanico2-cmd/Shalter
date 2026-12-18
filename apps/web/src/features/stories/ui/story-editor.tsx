/* eslint-disable simple-import-sort/imports -- React and React DOM imports are intentionally kept together for this editor. */
import { useQuery } from "@tanstack/react-query";
import { type PointerEvent as ReactPointerEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { Icon } from "@/shared/ui";

import { storyStickerPacks } from "../api/sticker-packs";
import { bakeStory, baseFontFraction, IMAGE_WIDTH_FRACTION, type Layer, loadImage, STORY_FILTERS, type StoryFilter, storyFilterValue } from "../lib/story-canvas";
import { STORY_MASKS } from "../lib/story-masks";
import { saveStoryDraft } from "../lib/story-drafts";

import styles from "./story-editor.module.css";

const STORY_EMOJI = [
  "😀", "😂", "😍", "🥳", "😎", "🤔", "😭", "😮", "😡", "🥰",
  "👍", "👎", "🙏", "👏", "🔥", "💯", "✨", "🎉", "❤️", "💔",
  "⭐", "🌟", "☀️", "🌙", "⚡", "🌈", "🎂", "🎁", "📸", "🎵",
];

const TEXT_COLORS = ["#ffffff", "#1b2130", "#c6403b", "#1f9d63", "#b9791c", "#7c6fd6", "#4a9df8"];

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

let uid = 0;

export type StoryAttachmentKind = "poll" | "checklist" | "contact" | "location" | "game" | "dice";

/**
 * Редактор фото истории — как openStoryEditor в public/js/components/storyEditor.js: текст «Aa»,
 * эмодзи и картинки поверх фото, перетаскивание, поворот и масштаб за уголок. «Готово» —
 * новый JPEG 1080×1920, «Пропустить» — исходный файл, «Отмена» и Esc — null.
 * Без файла — статья: белый холст и сразу поле для текста.
 */
export function StoryEditor({ file, onDone, onAttachment }: { file: File | null; onDone: (result: { file: File; sound?: File } | null) => void; onAttachment?: (kind: StoryAttachmentKind) => void }) {
  const stageRef = useRef<HTMLDivElement>(null);
  const imgInputRef = useRef<HTMLInputElement>(null);
  const soundInputRef = useRef<HTMLInputElement>(null);
  const [bg, setBg] = useState<HTMLImageElement | null>(null);
  const isVideo = !!file?.type.startsWith("video/");
  const videoUrl = useMemo(() => (isVideo && file ? URL.createObjectURL(file) : null), [file, isVideo]);
  useEffect(() => () => { if (videoUrl) URL.revokeObjectURL(videoUrl); }, [videoUrl]);
  const [initialText] = useState<Layer | null>(() => (file ? null : { id: ++uid, type: "text", text: "Текст", x: 0.5, y: 0.5, scale: 1, rotation: 0, color: "#ffffff", bg: false }));
  const [layers, setLayers] = useState<Layer[]>(() => (initialText ? [initialText] : []));
  const [selectedId, setSelectedId] = useState<number | null>(initialText?.id ?? null);
  const [editingId, setEditingId] = useState<number | null>(initialText?.id ?? null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [stickersOpen, setStickersOpen] = useState(false);
  const [masksOpen, setMasksOpen] = useState(false);
  const [maskQuery, setMaskQuery] = useState("");
  const [draftSaved, setDraftSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [attachmentsOpen, setAttachmentsOpen] = useState(false);
  const [sound, setSound] = useState<File | null>(null);
  const [filter, setFilter] = useState<StoryFilter>("original");
  const soundUrl = useMemo(() => (sound ? URL.createObjectURL(sound) : null), [sound]);
  const [stage, setStage] = useState({ width: 320, height: 568 });
  const urls = useRef<string[]>([]);
  const latestDone = useRef(onDone);
  useEffect(() => {
    latestDone.current = onDone;
  });

  const objectUrl = (f: Blob) => {
    const url = URL.createObjectURL(f);
    urls.current.push(url);
    return url;
  };

  useEffect(() => {
    if (!file || isVideo) return;
    let alive = true;
    loadImage(objectUrl(file)).then(
      (img) => alive && setBg(img),
      () => {}
    );
    const list = urls.current;
    return () => {
      alive = false;
      list.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [file, isVideo]);

  useEffect(() => () => { if (soundUrl) URL.revokeObjectURL(soundUrl); }, [soundUrl]);

  // В текстовой истории фонового файла нет, поэтому cleanup эффекта загрузки фона
  // не запускается. Освобождаем object URL всех добавленных фото/стикеров при закрытии.
  useEffect(() => () => { urls.current.forEach((url) => URL.revokeObjectURL(url)); }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") latestDone.current(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // Шрифт и ширина картинок — доли размера сцены, как в итоговом кадре.
  useLayoutEffect(() => {
    const measure = () => {
      const r = stageRef.current?.getBoundingClientRect();
      if (r?.width) setStage({ width: r.width, height: r.height });
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  const patch = (id: number, p: Partial<Layer>) => setLayers((list) => list.map((l) => (l.id === id ? { ...l, ...p } : l)));

  const addLayer = (partial: Omit<Layer, "id" | "color" | "bg">) => {
    // На белом холсте белый текст не виден — там по умолчанию тёмный.
    const layer: Layer = { id: ++uid, color: "#ffffff", bg: false, ...partial };
    setLayers((list) => [...list, layer]);
    setSelectedId(layer.id);
    return layer;
  };

  const addText = () => {
    const layer = addLayer({ type: "text", text: "Текст", x: 0.5, y: 0.5, scale: 1, rotation: 0 });
    setEditingId(layer.id);
  };

  const removeLayer = (id: number) => {
    setLayers((list) => list.filter((l) => l.id !== id));
    if (selectedId === id) setSelectedId(null);
  };

  const rect = () => stageRef.current!.getBoundingClientRect();

  const drag = (onMove: (ev: PointerEvent) => void) => {
    const up = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", up);
  };

  const beginMove = (e: ReactPointerEvent, layer: Layer) => {
    if (editingId === layer.id) return;
    e.stopPropagation();
    setSelectedId(layer.id);
    const r = rect();
    const { clientX: startX, clientY: startY } = e;
    drag((ev) => patch(layer.id, { x: clamp(layer.x + (ev.clientX - startX) / r.width, 0, 1), y: clamp(layer.y + (ev.clientY - startY) / r.height, 0, 1) }));
  };

  const beginTransform = (e: ReactPointerEvent, layer: Layer) => {
    e.stopPropagation();
    e.preventDefault();
    const r = rect();
    const cx = r.left + layer.x * r.width;
    const cy = r.top + layer.y * r.height;
    const startDist = Math.hypot(e.clientX - cx, e.clientY - cy) || 1;
    const startAngle = Math.atan2(e.clientY - cy, e.clientX - cx);
    drag((ev) => {
      const dist = Math.hypot(ev.clientX - cx, ev.clientY - cy);
      const angle = Math.atan2(ev.clientY - cy, ev.clientX - cx);
      patch(layer.id, { scale: clamp(layer.scale * (dist / startDist), 0.25, 6), rotation: layer.rotation + ((angle - startAngle) * 180) / Math.PI });
    });
  };

  const saveDraft = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const image = isVideo && file ? file : await bakeStory(bg, layers, filter);
      await saveStoryDraft({ file: image, name: file?.name ?? "Текстовая история", createdAt: Date.now() });
      setDraftSaved(true);
    } catch {
      setDraftSaved(false);
    } finally {
      setBusy(false);
    }
  };

  const done = async () => {
    if (busy) return;
    setBusy(true);
    if (isVideo && file) {
      onDone({ file, ...(sound ? { sound } : {}) });
      return;
    }
    try {
      if (file && !bg) throw new Error("нет фона");
      onDone({ file: await bakeStory(bg, layers, filter), ...(sound ? { sound } : {}) });
    } catch {
      if (file) onDone({ file, ...(sound ? { sound } : {}) });
      else setBusy(false);
    }
  };

  const selected = layers.find((l) => l.id === selectedId);

  return createPortal(
    <div className={styles.overlay} role="dialog" aria-modal="true" aria-label="Редактор истории" onPointerDown={(e) => e.target === e.currentTarget && setSelectedId(null)}>
      <div className={styles.editor}>
        <div className={styles.topbar}>
          <button type="button" className={styles.iconButton} title="Отмена" aria-label="Отмена" onClick={() => onDone(null)}>
            <Icon name="X" size={20} />
          </button>
          <div className={styles.tools}>
            {onAttachment ? (
              <button type="button" className={styles.tool} title="Добавить вложение" aria-label="Добавить вложение" onClick={() => { setActionsOpen(false); setAttachmentsOpen((open) => !open); }}>
                <Icon name="Paperclip" size={18} />
              </button>
            ) : null}
            {!isVideo ? <button type="button" className={styles.tool} title="Текст" onClick={addText}>Aa</button> : null}
            {!isVideo ? <button type="button" className={styles.tool} title="Эмодзи" aria-label="Эмодзи" onClick={() => {
                setStickersOpen(false);
                setEmojiOpen((o) => !o);
              }}>
              <Icon name="Smile" size={18} />
            </button> : null}
            {!isVideo ? <button type="button" className={styles.tool} title="Маски" aria-label="Маски" onClick={() => { setStickersOpen(false); setMasksOpen((open) => !open); }}>
              <Icon name="Star" size={18} />
            </button> : null}
            {!isVideo ? <button
              type="button"
              className={styles.tool}
              title="Стикеры"
              aria-label="Стикеры"
              onClick={() => {
                setEmojiOpen(false);
                setStickersOpen((o) => !o);
              }}
            >
              <Icon name="Sticker" size={18} />
            </button> : null}
            {!isVideo ? <button type="button" className={styles.tool} title="Картинка" aria-label="Картинка" onClick={() => imgInputRef.current?.click()}><Icon name="Image" size={18} /></button> : null}
          </div>
          {file ? (
            <button type="button" className={styles.skip} onClick={() => onDone({ file, ...(sound ? { sound } : {}) })}>
              {isVideo ? "Оригинал" : "Пропустить"}
            </button>
          ) : null}
        </div>

        {attachmentsOpen && onAttachment ? (
          <div className={styles.actionPanel} aria-label="Вложения истории">
            <button type="button" onClick={() => { setAttachmentsOpen(false); onAttachment("poll"); }}><Icon name="BarChart" size={17} />Опрос</button>
            <button type="button" onClick={() => { setAttachmentsOpen(false); onAttachment("checklist"); }}><Icon name="CheckCheck" size={17} />Чек-лист</button>
            <button type="button" onClick={() => { setAttachmentsOpen(false); onAttachment("contact"); }}><Icon name="User" size={17} />Контакт</button>
            <button type="button" onClick={() => { setAttachmentsOpen(false); onAttachment("location"); }}><Icon name="MapPin" size={17} />Место</button>
            <button type="button" onClick={() => { setAttachmentsOpen(false); onAttachment("game"); }}><Icon name="Zap" size={17} />Игра</button>
            <button type="button" onClick={() => { setAttachmentsOpen(false); onAttachment("dice"); }}><Icon name="Star" size={17} />Кубик</button>
          </div>
        ) : null}

        <div ref={stageRef} className={isVideo ? `${styles.stage} ${styles.videoStage}` : file ? styles.stage : `${styles.stage} ${styles.blank}`} onPointerDown={(e) => e.target === e.currentTarget && setSelectedId(null)}>
          {isVideo && videoUrl ? <video className={styles.bg} src={videoUrl} controls playsInline preload="metadata" /> : bg ? <img className={styles.bg} style={{ filter: storyFilterValue(filter) }} src={bg.src} alt="" /> : null}
          {!isVideo ? layers.map((layer) => (
            <LayerView
              key={layer.id}
              layer={layer}
              stage={stage}
              selected={layer.id === selectedId}
              editing={layer.id === editingId}
              onPointerDown={(e) => beginMove(e, layer)}
              onDoubleClick={() => layer.type === "text" && setEditingId(layer.id)}
              onTextDone={(text) => {
                patch(layer.id, { text: text.trim() || "Текст" });
                setEditingId(null);
              }}
              onRemove={() => removeLayer(layer.id)}
              onTransform={(e) => beginTransform(e, layer)}
              onToggleBg={() => patch(layer.id, { bg: !layer.bg })}
            />
          )) : null}
        </div>

        {file && !isVideo ? (
          <div className={styles.filters} aria-label="Фильтры">
            {STORY_FILTERS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={filter === item.id ? `${styles.filter} ${styles.filterActive}` : styles.filter}
                onClick={() => setFilter(item.id)}
              >
                <span className={styles.filterPreview} style={{ filter: item.value }} aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        ) : null}

        {soundUrl ? (
          <div className={styles.soundChip}>
            <Icon name="Volume" size={15} />
            <span>{sound?.name}</span>
            <audio src={soundUrl} controls preload="metadata" />
            <button type="button" title="Убрать звук" aria-label="Убрать звук" onClick={() => setSound(null)}><Icon name="X" size={13} /></button>
          </div>
        ) : null}
        {actionsOpen ? (
          <div className={styles.actionPanel} aria-label="Дополнительные действия">
            {!isVideo ? (
              <>
                <button type="button" onClick={() => { setActionsOpen(false); addText(); }}><Icon name="FileText" size={17} />Текст</button>
                <button type="button" onClick={() => { setActionsOpen(false); setEmojiOpen(true); }}><Icon name="Smile" size={17} />Эмодзи</button>
                <button type="button" onClick={() => { setActionsOpen(false); setStickersOpen(true); }}><Icon name="Sticker" size={17} />Анимированный стикер</button>
                <button type="button" onClick={() => { setActionsOpen(false); imgInputRef.current?.click(); }}><Icon name="Image" size={17} />Фото</button>
              </>
            ) : null}
            <button type="button" onClick={() => { setActionsOpen(false); soundInputRef.current?.click(); }}><Icon name="Volume" size={17} />{isVideo ? "Добавить звук" : "Звук"}</button>
          </div>
        ) : null}
        {!isVideo && emojiOpen ? (
          <div className={styles.emojiPanel}>
            {STORY_EMOJI.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => {
                  addLayer({ type: "emoji", text: emoji, x: 0.5, y: 0.4, scale: 1, rotation: 0 });
                  setEmojiOpen(false);
                }}
              >
                {emoji}
              </button>
            ))}
          </div>
        ) : null}
        {!isVideo && masksOpen ? (
          <div className={styles.stickerPanel} aria-label="Маски историй">
            <input className={styles.maskSearch} value={maskQuery} onChange={(event) => setMaskQuery(event.target.value)} placeholder="Поиск масок по названию…" aria-label="Поиск масок" />
            <div className={styles.maskResults}>
              {STORY_MASKS.filter((mask) => `${mask.name} ${mask.description} ${mask.category}`.toLowerCase().includes(maskQuery.toLowerCase())).map((mask) => (
                <button key={mask.id} type="button" className={styles.maskItem} title={mask.description} onClick={() => { addLayer({ type: "emoji", text: mask.emoji, x: 0.5, y: 0.38, scale: 1.7, rotation: 0 }); setMasksOpen(false); }}>
                  <span>{mask.emoji}</span><strong>{mask.name}</strong><small>{mask.description}</small>
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {!isVideo && stickersOpen ? (
          <StickerPanel
            onPick={async (url) => {
              setStickersOpen(false);
              // Стикеры лежат в /uploads того же сайта — холст при сборке не «пачкается».
              const img = await loadImage(url).catch(() => null);
              if (img) addLayer({ type: "image", img, ratio: img.naturalHeight / img.naturalWidth || 1, x: 0.5, y: 0.4, scale: 0.75, rotation: 0 });
            }}
          />
        ) : null}
        {!isVideo && selected?.type === "text" ? (
          <div className={styles.colors}>
            {TEXT_COLORS.map((color) => (
              <button key={color} type="button" className={styles.colorDot} style={{ background: color }} aria-label={`Цвет ${color}`} onClick={() => patch(selected.id, { color })} />
            ))}
          </div>
        ) : null}
        {!isVideo ? <input
          ref={imgInputRef}
          type="file"
          accept="image/*"
          hidden
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            const img = await loadImage(objectUrl(f)).catch(() => null);
            if (img) addLayer({ type: "image", img, ratio: img.naturalHeight / img.naturalWidth, x: 0.5, y: 0.5, scale: 1, rotation: 0 });
          }}
        /> : null}
        <input
          ref={soundInputRef}
          type="file"
          accept="audio/*"
          hidden
          onChange={(e) => {
            setSound(e.target.files?.[0] ?? null);
            e.target.value = "";
          }}
        />
        <button type="button" className={styles.actionFab} title="Добавить" aria-label="Добавить" onClick={() => setActionsOpen((open) => !open)}>
          <Icon name={actionsOpen ? "X" : "Plus"} size={22} />
        </button>
        <div className={styles.footerActions}>
          <button type="button" className={styles.draftButton} disabled={busy || draftSaved} onClick={() => void saveDraft()}>
            {busy ? "Сохраняем…" : draftSaved ? "Черновик сохранён" : "В черновик"}
          </button>
          <button type="button" className={styles.done} disabled={busy} onClick={() => void done()}>
            {busy ? "Сохраняем…" : "Готово"}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

/** Стикеры из своих паков — те же, что в панели стикеров чата; клик кладёт стикер слоем на кадр. */
function StickerPanel({ onPick }: { onPick: (url: string) => void }) {
  const packs = useQuery(storyStickerPacks());
  const list = (packs.data ?? []).filter((p) => p.stickers.length);
  return (
    <div className={styles.stickerPanel} aria-label="Стикеры">
      {packs.isPending ? (
        <p className={styles.stickerEmpty}>Загружаем…</p>
      ) : list.length === 0 ? (
        <p className={styles.stickerEmpty}>У вас пока нет стикерпаков</p>
      ) : (
        list.map((pack) => (
          <section key={pack.id} aria-label={pack.name}>
            <div className={styles.stickerPackName}>{pack.name}</div>
            <div className={styles.stickerGrid}>
              {pack.stickers.map((s) => (
                <button key={s.id} type="button" title={s.emoji} aria-label={s.emoji} onClick={() => onPick(s.url)}>
                  <img src={s.url} alt="" loading="lazy" draggable={false} />
                </button>
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}

type LayerViewProps = {
  layer: Layer;
  stage: { width: number; height: number };
  selected: boolean;
  editing: boolean;
  onPointerDown: (e: ReactPointerEvent) => void;
  onDoubleClick: () => void;
  onTextDone: (text: string) => void;
  onRemove: () => void;
  onTransform: (e: ReactPointerEvent) => void;
  onToggleBg: () => void;
};

function LayerView({ layer, stage, selected, editing, onPointerDown, onDoubleClick, onTextDone, onRemove, onTransform, onToggleBg }: LayerViewProps) {
  const textRef = useRef<HTMLSpanElement>(null);
  // Новый текст — сразу в правку с выделенным «Текст», как startEditingText.
  useEffect(() => {
    const node = textRef.current;
    if (!editing || !node) return;
    node.focus();
    const range = document.createRange();
    range.selectNodeContents(node);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  }, [editing]);

  const stop = (e: ReactPointerEvent) => e.stopPropagation();
  return (
    <div
      className={selected ? `${styles.layer} ${styles.selected}` : styles.layer}
      style={{ left: `${layer.x * 100}%`, top: `${layer.y * 100}%`, transform: `translate(-50%, -50%) rotate(${layer.rotation}deg) scale(${layer.scale})` }}
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
    >
      {layer.type === "image" ? (
        <img className={styles.layerImg} src={layer.img?.src} alt="" style={{ width: IMAGE_WIDTH_FRACTION * stage.width }} />
      ) : layer.type === "emoji" ? (
        <span className={styles.layerEmoji} style={{ fontSize: baseFontFraction("emoji") * stage.height }}>
          {layer.text}
        </span>
      ) : (
        <span
          // Правленный текст в DOM расходится с React — после правки узел собираем заново.
          key={layer.text}
          ref={textRef}
          className={layer.bg ? `${styles.layerText} ${styles.withBg}` : styles.layerText}
          contentEditable={editing}
          suppressContentEditableWarning
          style={{ fontSize: baseFontFraction("text") * stage.height, color: layer.color }}
          onBlur={(e) => editing && onTextDone(e.currentTarget.textContent ?? "")}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              e.currentTarget.blur();
            }
          }}
        >
          {layer.text}
        </span>
      )}
      {selected ? (
        <>
          <button type="button" className={styles.layerDel} title="Удалить" aria-label="Удалить" onPointerDown={stop} onClick={onRemove}>
            <Icon name="X" size={11} />
          </button>
          <span className={styles.handle} onPointerDown={onTransform} />
          {layer.type === "text" ? (
            <button type="button" className={styles.bgToggle} title="Подложка" onPointerDown={stop} onClick={onToggleBg}>
              A
            </button>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
