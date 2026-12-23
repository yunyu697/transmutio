import { formatBytes } from "@transmutio/design-tokens";
import { Help } from "./Help";
import { Icon } from "./Icon";
import type { ExifFields, ExifSnapshotResult, MediaInfo } from "../lib/api";

/**
 * EXIF 元数据写入的预览目的：不是「画面长什么样」（像素不动），而是
 * 「到底哪几个标签会被写、写到哪个字段上、哪些文件写不了、原来有什么会被盖掉」。
 *
 * 后端事实（src-tauri/src/exif_write.rs，纯 little_exif，不走 exiftool）：
 * - 写入前先复制源文件 → 加标签 → 逐项回读比对 → 原子改名；任何失败删除中间文件；
 * - 只动这 9 个字段，其它标签（GPS、ICC、缩略图、拍摄参数）随复制原样留在副本里；
 * - 空白字段不写；一个都没填直接拒绝（不产生空元数据副本）；
 * - 拍摄时间只认 `YYYY:MM:DD HH:MM:SS`（19 字节），不做模糊解析；
 * - 方向只写标记（1–8），不转像素、不重采样；
 * - 格式白名单 jpg/jpeg/png/tif/tiff/webp/heic/heif/hif/avif/jxl，bmp / gif 会被拒。
 */

const WRITABLE = ["jpg", "jpeg", "png", "tif", "tiff", "webp", "heic", "heif", "hif", "avif", "jxl"];
/** 对话框过滤用同一份清单（后端 little_exif 的白名单原样）。 */
export const EXIF_EXTENSIONS = WRITABLE;

const extOf = (path: string) => {
  const raw = path.split(/[\\/]/).pop() ?? "";
  const dot = raw.lastIndexOf(".");
  return dot < 0 ? "" : raw.slice(dot + 1).toLowerCase();
};

/** 面板的对话框过滤与守卫共用这一个白名单，别再各写一份。 */
export const exifWritable = (path: string) => WRITABLE.includes(extOf(path));

const LABEL: Record<string, string> = {
  jpg: "JPG",
  jpeg: "JPG",
  png: "PNG",
  tif: "TIFF",
  tiff: "TIFF",
  webp: "WebP",
  heic: "HEIC",
  heif: "HEIF",
  hif: "HIF",
  avif: "AVIF",
  jxl: "JXL",
};

/** 9 个可写字段：界面名 + EXIF 标签名，顺序与后端 set_tags 一致。 */
const TEXT_FIELDS: { key: keyof ExifFields; label: string; tag: string }[] = [
  { key: "description", label: "描述", tag: "ImageDescription" },
  { key: "artist", label: "作者", tag: "Artist" },
  { key: "copyright", label: "版权", tag: "Copyright" },
  { key: "software", label: "软件", tag: "Software" },
  { key: "dateTimeOriginal", label: "拍摄时间", tag: "DateTimeOriginal" },
  { key: "make", label: "厂商", tag: "Make" },
  { key: "model", label: "型号", tag: "Model" },
  { key: "lensModel", label: "镜头", tag: "LensModel" },
];

const ORIENT_NOTE: Record<number, string> = {
  1: "正常方向",
  3: "查看器转 180°",
  6: "查看器顺时针转 90°",
  8: "查看器逆时针转 90°",
};

/** 现有标签数：只数本模块能读到的 9 个，读不到不算 0。 */
function tagCount(snap: ExifSnapshotResult | undefined): number | null {
  if (!snap || !snap.snapshot) return null;
  const s = snap.snapshot;
  const values = [
    s.description,
    s.artist,
    s.copyright,
    s.software,
    s.dateTimeOriginal,
    s.make,
    s.model,
    s.lensModel,
  ];
  return values.filter((v) => v && v.trim()).length + (s.orientation ? 1 : 0);
}

export function ExifPlan({
  files,
  fields,
  dateRaw,
  snaps,
  onRemove,
  done = false,
  doneCount = 0,
  onReopen,
}: {
  files: MediaInfo[];
  fields: ExifFields;
  /** 界面上「拍摄时间」输入框的原值（用来抓「填了但没转换成合法格式」）。 */
  dateRaw: string;
  snaps: Record<string, ExifSnapshotResult>;
  onRemove?: (path: string) => void;
  /** 已经写完一轮：卡留住，但收成一张缩略摘要——清单里逐行那套是「将写什么」，这时候已经发生过。 */
  done?: boolean;
  doneCount?: number;
  /** 从摘要退回写入单（换字段再写一轮 / 要动清单） */
  onReopen?: () => void;
}) {
  const written = TEXT_FIELDS.filter((field) => {
    const value = fields[field.key];
    return typeof value === "string" && value.trim().length > 0;
  });
  const orientation = fields.orientation;
  const fieldCount = written.length + (orientation ? 1 : 0);

  const rows = files.map((file) => {
    const ext = extOf(file.path);
    const ok = WRITABLE.includes(ext);
    const snap = snaps[file.path];
    return { file, ext, ok, snap, count: tagCount(snap) };
  });
  const blockedRows = rows.filter((row) => !row.ok);
  const totalBytes = rows.reduce((sum, row) => sum + (row.file.sizeBytes ?? 0), 0);

  /** 界面看着填了、toExifDate 却没转出来：不能让它静默不写。 */
  const dateBroken = dateRaw.trim().length > 0 && !fields.dateTimeOriginal;

  return (
    <div data-pv="exif" data-done={done ? "true" : "false"} className={`pv-stage fp${done ? " is-done" : ""}`}>
      <div className="cb-head">
        <div className="cb-title">
          <b>EXIF 写入单</b>
          <span>
            {done
              ? `${doneCount}/${rows.length} 张已写入 · 源文件未动`
              : `${fieldCount} 个字段 · 只写副本 · 写完逐项回读`}
          </span>
        </div>
        <div className="cb-sum">
          {rows.length} 张 · {rows.length - blockedRows.length} 张能写
          {blockedRows.length ? `、${blockedRows.length} 张会被拒` : ""}
          <br />
          源合计 {formatBytes(totalBytes)} · 副本另存，同名自动加 (1)
        </div>
      </div>

      {/* 写完一轮：卡留着（同一批文件、同一组字段还在），但只留摘要；逐张结果在下面。 */}
      {done ? (
        <div className="fp-done">
          <b>{doneCount === rows.length ? "全部写入" : `${doneCount} / ${rows.length} 写入`}</b>
          <span>
            源文件逐字节未动，副本在输出目录 · 写进的是上面 {fieldCount || "列出的"} 个字段 · 逐张结果见下方
          </span>
          {onReopen ? (
            <button type="button" className="fp-reopen" onClick={onReopen} title="退回写入单：改字段再写一轮，或者动清单">
              回到写入单
            </button>
          ) : null}
        </div>
      ) : null}

      {blockedRows.length ? (
        <div className="fp-warn">
          {blockedRows.map((row) => row.file.name).join("、")} 写不了 EXIF：这一版只支持 jpg / png / tiff / webp / heic / avif / jxl，bmp、gif 都会被拒「不支持的格式」。先转成 JPG / PNG 再来，或从清单里移出。
        </div>
      ) : null}
      {fieldCount === 0 ? (
        <div className="fp-warn">
          一个字段都没填：后端不写空元数据（避免产生一堆看着像改过、其实没信息的副本），先在上栏填一项再开始。
        </div>
      ) : null}
      {dateBroken ? (
        <div className="fp-warn">
          拍摄时间填得不完整：「{dateRaw}」不会写进去。要年月日 + 时分（选完整时间），落盘时补成 YYYY:MM:DD HH:MM:SS。
        </div>
      ) : null}

      {fieldCount > 0 ? (
        <ul className="ex-fields">
          {written.map((field) => (
            <li key={field.key}>
              <b>{field.label}</b>
              <span title={String(fields[field.key])}>{String(fields[field.key])}</span>
              <em>{field.tag}</em>
            </li>
          ))}
          {orientation ? (
            <li>
              <b>方向</b>
              <span>
                {orientation} · {ORIENT_NOTE[orientation] ?? "任意 1–8"}
              </span>
              <em>Orientation</em>
            </li>
          ) : null}
        </ul>
      ) : null}

      <ul className="fp-rows" hidden={done}>
        {rows.map(({ file, ext, ok, snap, count }) => (
          <li key={file.path} className={`fp-row${ok ? "" : " bad"}`}>
            <div className="fp-name">
              <b title={file.path}>{file.name}</b>
              <span className="fp-why">
                {LABEL[ext] ?? (ext ? ext.toUpperCase() : "未知格式")}
                {/* 能不能写由 `.fp-dim` 的「不进写入」说一次（U-86）；这一行只说格式与落盘方式 */}
                {ok ? " · 副本 → 同名文件，源图不动" : ""}
              </span>
              <span className="fp-dim">
                源 {file.sizeBytes ? formatBytes(file.sizeBytes) : "体积未知"} ·{" "}
                {file.width && file.height ? `${file.width}×${file.height}` : "尺寸未知"} ·{" "}
                {!ok
                  ? "不进写入"
                  : snap?.error
                    ? "现有元数据读失败"
                    : count === null
                      ? "现有元数据未知"
                      : count > 0
                        ? `现有 ${count} 个同类标签，写到的项会被盖掉`
                        : "现有同类标签为空，等于新增"}
              </span>
            </div>
            <em className={`fp-tag ${ok ? "same" : "bad"}`}>{ok ? "可写" : "会被拒"}</em>
            {onRemove ? (
              <button
                type="button"
                className="rm"
                onClick={() => onRemove(file.path)}
                title={`移出 ${file.name}`}
                aria-label={`移出 ${file.name}`}
              >
                <Icon name="close" size={11} />
              </button>
            ) : (
              <i aria-hidden="true" />
            )}
          </li>
        ))}
      </ul>

      {done ? null : (
      <Help>
        {fieldCount > 0 ? `只动上面这 ${fieldCount} 个字段` : "只动上面列出的字段"}：其它标签（GPS、ICC、缩略图、曝光参数）随复制原样留在副本里，不会被清掉。
        空白字段不写入；一个都没填后端直接拒绝，不会产出空元数据副本。
        拍摄时间只认 YYYY:MM:DD HH:MM:SS，不做模糊解析；填不完整会被拦，不会静默跳过。
        方向只写标记不转像素：看图软件按它转，文件里每个像素都没动，也不重采样。
        写完逐项回读比对，不一致就删掉这份副本并报失败——不会出现「以为写上了、其实没写」。
      </Help>
      )}
    </div>
  );
}
