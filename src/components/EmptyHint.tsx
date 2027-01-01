import type { ReactNode } from "react";
import { Icon } from "./Icon";
import { Help } from "./Help";

/**
 * 空态提示：所有面板共用同一行。
 *
 * 为什么单独立一个组件：此前只有视频转码 / 拼图之外的少数面板手写了 `.wb-tip`，
 * 图片、音频、合成三类面板空态时主区整片空白——同一状态按面板零散实现，必然漏
 * （见台账 U-81）。这里把「一行操作语 + 问号」定成唯一形状，谁需要谁引用。
 *
 * 口径：常驻只留一句「怎么把文件弄进来」；「加进来之后长什么样」进问号。
 */
export function EmptyHint({
  icon = "watermark",
  text,
  help,
}: {
  icon?: string;
  text: string;
  help: ReactNode;
}) {
  return (
    <div className="wb-tip">
      <Icon name={icon} size={15} />
      <span>{text}</span>
      <Help>{help}</Help>
    </div>
  );
}

/** 三类面板的通用文案：同一句话不重复写九遍。 */
export const EMPTY_TEXT = "把文件拖进窗口，或点右下「加入文件」";

/**
 * 清单非空但一张都读不出来（全 error）时的回退文案（P-102）。
 * 跟空态共用同一个容器，只换这一句：此时说「拖文件进来」是错的——文件已经在了，
 * 只是全为空或损坏，预览卡一张都排不出来，不给这句主区就是一片空白。
 */
export const UNUSABLE_TEXT = "清单里的文件都读不出来：右键清空后重新加入";
