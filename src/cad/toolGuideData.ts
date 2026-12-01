/**
 * Structured engineering documentation for every control on the Left ToolRail.
 * Decoupled from JSX so coverage, shortcut parity, and navigation logic are unit-testable.
 */

import {
  ANGLE_FLIP_SHORTCUT,
  CONSTRUCTION_TOGGLE_SHORTCUT,
  TOOL_SHORTCUTS,
} from './shortcuts';
import { ToolMode } from './types';

export type LeftRailGuideId = ToolMode | 'UNDO' | 'REDO' | 'DELETE';

export type ToolGuideGroupKey = 'nav' | 'draw' | 'modify' | 'edit';

export interface ToolGuideGroupMeta {
  key: ToolGuideGroupKey;
  title: string;
  subtitle: string;
}

export interface ToolGuideShortcutNote {
  keys: string[];
  action: string;
}

export interface ToolGuideEntry {
  id: LeftRailGuideId;
  group: ToolGuideGroupKey;
  /** Non-null for interactive canvas tools that can be activated directly from the guide */
  toolMode: ToolMode | null;
  name: string;
  shortLabel: string;
  shortcut: string;
  /** Concise 1-line summary shown on the clickable card in GuideModal */
  summary: string;
  /** Detailed engineering overview shown in the popup dialog */
  overview: string;
  /** Ordered step-by-step workflow */
  steps: string[];
  /** How this tool interacts with the parametric solver, DOF, groups, or layers */
  constraintNotes: string[];
  /** Practical drafting tips */
  tips: string[];
  /** Key shortcuts related to this tool */
  relatedShortcuts: ToolGuideShortcutNote[];
}

export const TOOL_GUIDE_GROUPS: ToolGuideGroupMeta[] = [
  { key: 'nav', title: '导航与选择', subtitle: '图元选中、框选、拖拽与画布视野控制' },
  { key: 'draw', title: '基础绘图', subtitle: '绘制直线、矩形、圆与圆弧（自动归入当前激活图层）' },
  { key: 'modify', title: '高级修改与标注', subtitle: '参数化旋转、镜像、阵列、转角加工、布尔组合与尺寸驱动' },
  { key: 'edit', title: '底部编辑操作', subtitle: '历史撤销、重做与所选图元安全删除' },
];

export const LEFT_RAIL_TOOL_GUIDES: ToolGuideEntry[] = [
  {
    id: 'SELECT',
    group: 'nav',
    toolMode: 'SELECT',
    name: '选择 / 拖拽',
    shortLabel: '选择',
    shortcut: TOOL_SHORTCUTS.SELECT,
    summary: '点选、蓝/绿双模式框选、拖拽欠约束几何与进入编组编辑',
    overview:
      '默认交互模式，用于选中单个或多个图元/端点，对欠约束的图形进行实时拖拽试探，以及点击画布尺寸框直接修改驱动数值。所有操作均与约束求解器及图层锁定状态实时联动。',
    steps: [
      '点击任意图元或端点即可单选；按住 Shift 连续点击可逐个加选或取消选中。',
      '在空白区域按住鼠标左键拖动可启动框选：从左向右拖动（蓝色实线框）仅选中完全包含在内的图元；从右向左拖动（绿色虚线框）选中框内及与之相交的全部图元。',
      '拖动未完全约束（蓝色）的端点或线段，可在保持现有约束的前提下实时预览并调整形状。',
      '点击编组内任意成员将整体选中并协同移动该编组；双击编组可展开进入内部单独编辑，按 Esc 退出编组编辑。',
    ],
    constraintNotes: [
      '已完全约束（深色）的图元自由度 DOF = 0，拖拽不会改变其几何位置；可开启「DOF 视图」查看仍可移动的部位。',
      '隐藏图层上的图元自动跳过拾取与框选；锁定图层上的图元保持可见且支持捕捉参考，但禁止选中拖拽。',
    ],
    tips: [
      '框选时同时按住 Shift，可将新框选结果累加到当前选区中。',
      '选中多个图元后，可直接在右侧「图层」或「特征树」中批量切换所属图层，或按 Ctrl+G 快速成组。',
    ],
    relatedShortcuts: [
      { keys: [TOOL_SHORTCUTS.SELECT], action: '切换到选择工具' },
      { keys: ['Shift', '左键'], action: '加选 / 减选图元或叠加框选' },
      { keys: ['Ctrl', 'G'], action: '将已选多个图元成组' },
      { keys: ['Esc'], action: '清空选区或退出编组编辑' },
    ],
  },
  {
    id: 'PAN',
    group: 'nav',
    toolMode: 'PAN',
    name: '平移视图',
    shortLabel: '平移',
    shortcut: TOOL_SHORTCUTS.PAN,
    summary: '按住左键自由拖动画布视野，不改动任何图元坐标',
    overview:
      '用于在复杂大型工程图中快速浏览不同局部区域。平移仅移动视口摄像机，不会触发几何求解器，也不会影响图元的真实工程坐标（mm）。',
    steps: [
      '点击左侧「平移」按钮或按 M 键进入平移模式，光标变为抓手形状。',
      '在画布任意位置按住鼠标左键拖动即可平滑移动画布视野。',
      '配合鼠标滚轮可围绕光标位置定点缩放；点击右下角「适应画布」按钮可一键居中显示全部图元。',
    ],
    constraintNotes: [
      '视图平移与缩放属于纯显示操作，不会产生撤销记录，也不会改变模型 DOF 或约束状态。',
    ],
    tips: [
      '在任何绘图或修改工具下，直接按住「鼠标中键」拖动也可临时平移视图，松开后自动回到原工具。',
    ],
    relatedShortcuts: [
      { keys: [TOOL_SHORTCUTS.PAN], action: '切换到平移视图模式' },
      { keys: ['中键拖动'], action: '任意模式下临时平移画布' },
      { keys: ['滚轮'], action: '以鼠标位置为中心放大 / 缩小' },
    ],
  },
  {
    id: 'LINE',
    group: 'draw',
    toolMode: 'LINE',
    name: '直线',
    shortLabel: '直线',
    shortcut: TOOL_SHORTCUTS.LINE,
    summary: '连续首尾相接绘制折线轮廓，支持对象捕捉与实时长度反馈',
    overview:
      '用于绘制零件直线轮廓、斜边以及对称基准线。默认启用连续折线模式，每段新直线会自动复用上一段的终点，保证封闭轮廓顶点严格重合。',
    steps: [
      '按 L 键或点击「直线」工具，在画布上点击确定第一段直线的起点（靠近已有端点或圆心时会自动吸附捕捉）。',
      '移动鼠标观察实时预览线与坐标提示，再次点击确定终点，系统自动衔接开始下一段直线。',
      '若终点闭合到已有端点，系统自动闭合结束；如需提前断开连续绘制，点击鼠标右键或按 Esc 键即可。',
    ],
    constraintNotes: [
      '新绘制的直线会自动归入当前激活的工程图层（默认「轮廓线」）；若当前图层已隐藏或锁定，系统将弹窗提醒切换图层。',
      '绘制完成后，选中直线按 H（水平）/ V（竖直）/ U（切换为构造线）可快速完成约束或辅助线定义。',
    ],
    tips: [
      '再次按 Esc 可直接从直线工具切回「选择」模式。',
      '画对称零件时，可先切到「中心线」图层画一条参考轴线，按 U 设为构造线并用 X 固定端点。',
    ],
    relatedShortcuts: [
      { keys: [TOOL_SHORTCUTS.LINE], action: '启动直线工具' },
      { keys: ['右键 / Esc'], action: '结束当前连续画线' },
      { keys: [CONSTRUCTION_TOGGLE_SHORTCUT], action: '将选中直线切换为构造线' },
    ],
  },
  {
    id: 'RECTANGLE',
    group: 'draw',
    toolMode: 'RECTANGLE',
    name: '矩形',
    shortLabel: '矩形',
    shortcut: TOOL_SHORTCUTS.RECTANGLE,
    summary: '两点对角快速生成带水平/竖直约束的参数化闭合矩形',
    overview:
      '一次两点操作即可生成四条首尾共享顶点的闭合直线，并自动附加全部四边的水平与竖直几何约束，避免手动逐边画线和重复施加正交约束。',
    steps: [
      '按 R 键或点击「矩形」工具。',
      '在画布上点击确定矩形的第一个角点（支持网格及已有端点捕捉）。',
      '拖动鼠标预览矩形范围与长宽尺寸，再次点击确定对角顶点，完成参数化矩形创建。',
    ],
    constraintNotes: [
      '系统自动为上下边添加「水平 (H)」、左右边添加「竖直 (V)」，四个顶点天然重合，无需额外重合约束。',
      '矩形四条边自动归入当前激活图层；后续只需用智能尺寸 (D) 标注长、宽并固定一个角点即可达到完全约束（DOF = 0）。',
    ],
    tips: [
      '创建后四条边会保持自动选中状态，方便立即成组（Ctrl+G）或指定目标图层。',
      '需要圆角矩形或斜角底板时，先画矩形再配合「倒角 (K)」或「倒圆角 (F)」效率最高。',
    ],
    relatedShortcuts: [
      { keys: [TOOL_SHORTCUTS.RECTANGLE], action: '启动矩形工具' },
      { keys: [TOOL_SHORTCUTS.DIMENSION], action: '标注矩形长宽驱动尺寸' },
      { keys: ['Esc'], action: '取消当前正在拉取的矩形' },
    ],
  },
  {
    id: 'CIRCLE',
    group: 'draw',
    toolMode: 'CIRCLE',
    name: '圆',
    shortLabel: '圆',
    shortcut: TOOL_SHORTCUTS.CIRCLE,
    summary: '先定圆心、再定半径绘制参数化圆（螺栓孔、轴孔、外圆）',
    overview:
      '用于绘制机械零件中的安装孔、定位销孔、法兰外圆或辅助分度圆。圆由「圆心点 + 半径参数」共同定义，支持同心、相切、相等及直径/半径尺寸驱动。',
    steps: [
      '按 C 键或点击「圆」工具。',
      '点击确定圆心位置（可将光标移近已有圆心实现同心捕捉，或捕捉线段端点）。',
      '向外拖动鼠标观察实时半径预览，再次点击圆周上任意一点确定初始半径。',
    ],
    constraintNotes: [
      '单个自由圆包含 3 个自由度（圆心 X、圆心 Y 与半径 R）；标注直径 (Ø) 或半径 (R) 后即可锁定大小。',
      '多个等径安装孔只需标注一个孔的直径，再选中两孔按 E（相等约束）即可实现一改全改。',
    ],
    tips: [
      '绘制多个孔位阵列时，推荐先画一个基准孔并约束直径，再使用「矩阵阵列 (Z)」批量生成。',
      '需要将圆用作分度圆/参考线时，可将其归入「中心线」或「辅助线」图层。',
    ],
    relatedShortcuts: [
      { keys: [TOOL_SHORTCUTS.CIRCLE], action: '启动画圆工具' },
      { keys: ['O'], action: '对选中的两个圆施加同心约束' },
      { keys: ['E'], action: '对选中的两个圆施加等径约束' },
    ],
  },
  {
    id: 'ARC',
    group: 'draw',
    toolMode: 'ARC',
    name: '圆弧',
    shortLabel: '圆弧',
    shortcut: TOOL_SHORTCUTS.ARC,
    summary: '依次指定圆心、起点与终点，绘制精确参数化圆弧段',
    overview:
      '用于绘制凸台圆弧、槽口端弧或自定义过渡弧段。采用「圆心 → 起点 → 终点」三步定位法，保证圆弧半径与起止角精度，并天然兼容封闭轮廓布尔运算。',
    steps: [
      '按 A 键或点击「圆弧」工具。',
      '第 1 步：点击确定圆弧的圆心位置。',
      '第 2 步：移动鼠标并点击确定圆弧的起始点（同时决定圆弧半径）。',
      '第 3 步：绕圆心逆时针扫过所需角度并点击确定终点，生成参数化圆弧。',
    ],
    constraintNotes: [
      '圆弧包含圆心、起点、终点三个受约束点及半径参数；可与相邻直线施加「相切 (T)」和端点「重合 (J)」实现光滑过渡。',
      '新圆弧自动继承当前激活图层，并支持导出为标准 DXF ARC 与矢量 SVG 椭圆弧路径。',
    ],
    tips: [
      '如果只需在两条相交直线间做圆角过渡，直接使用「倒圆角 (F)」会自动修剪直线并施加相切与半径约束，比手动画弧更快。',
    ],
    relatedShortcuts: [
      { keys: [TOOL_SHORTCUTS.ARC], action: '启动圆弧工具' },
      { keys: ['T'], action: '对圆弧与相邻直线施加相切约束' },
      { keys: ['Esc'], action: '取消当前未完成的圆弧绘制' },
    ],
  },
  {
    id: 'TRIM',
    group: 'modify',
    toolMode: 'TRIM',
    name: '修剪',
    shortLabel: '修剪',
    shortcut: TOOL_SHORTCUTS.TRIM,
    summary: '点击两交点间的多余线段、圆弧或圆扇段，实时红色虚线预览并精确裁切',
    overview:
      '高频草图修剪工具。自动检测当前图元与画布中所有可见边界图元（直线、圆、圆弧）的交点，将鼠标悬停所在子段以红色虚线高亮预览，点击即可精准裁去多余端头或在中间打断。',
    steps: [
      '按 1 键或点击左侧「修剪」工具（也可在底部命令栏输入 TR）。',
      '将鼠标悬停在需要裁除的直线段、圆周段或圆弧段上，确认红色虚线预览位置。',
      '单击鼠标左键立即执行修剪；支持连续点击修剪多处多余线条。',
    ],
    constraintNotes: [
      '端头修剪会保留原直线的方向约束（如水平/竖直），并自动移除已失效的旧长度标注。',
      '隐藏图层图元不参与边界检测；锁定图层上的图元受保护不可被修剪。',
    ],
    tips: [
      '画完交叉辅助线或轮廓线后，用「修剪 (1)」配合「延伸 (2)」可快速整理出干净封闭轮廓。',
    ],
    relatedShortcuts: [
      { keys: [TOOL_SHORTCUTS.TRIM], action: '启动修剪工具' },
      { keys: ['Ctrl', 'Z'], action: '撤销刚执行的修剪' },
    ],
  },
  {
    id: 'EXTEND',
    group: 'modify',
    toolMode: 'EXTEND',
    name: '延伸',
    shortLabel: '延伸',
    shortcut: TOOL_SHORTCUTS.EXTEND,
    summary: '点击直线或圆弧靠近端头一侧，自动沿原方向延伸至最近可见边界交点',
    overview:
      '用于快速补齐未闭合的线段或圆弧端头。悬停时系统自动沿该端头的延长线/圆周轨迹搜索最近可见图元交点，并以蓝色虚线预览延伸段，单击即可精准对接。',
    steps: [
      '按 2 键或点击左侧「延伸」工具（或在命令栏输入 EX）。',
      '将鼠标移近需要延长的直线或圆弧端头，观察蓝色虚线延伸预览。',
      '单击鼠标左键将端头延伸并精准吸附到边界交点上。',
    ],
    constraintNotes: [
      '延伸会复用边界交点坐标，便于后续直接施加重合或形成封闭轮廓进行布尔运算。',
      '锁定图层上的图元不可被延伸修改，但可作为延伸目标边界。',
    ],
    tips: [
      '同一条直线鼠标靠哪一端，系统就自动往哪一端延伸。',
    ],
    relatedShortcuts: [
      { keys: [TOOL_SHORTCUTS.EXTEND], action: '启动延伸工具' },
      { keys: ['Ctrl', 'Z'], action: '撤销刚执行的延伸' },
    ],
  },
  {
    id: 'OFFSET',
    group: 'modify',
    toolMode: 'OFFSET',
    name: '等距偏移',
    shortLabel: '偏移',
    shortcut: TOOL_SHORTCUTS.OFFSET,
    summary: '按指定间距生成平行直线、同心圆/弧或整圈闭合轮廓偏移，并支持参数化绑定',
    overview:
      '用于快速创建壁厚轮廓、等距筋板、同心法兰环及平行基准线。支持单图元偏移与闭合多边形整圈等距偏移，悬停画布左右/内外两侧即可切换偏移方向并实时预览，还可一键附加平行+间距或同心约束。',
    steps: [
      '按 3 键或点击左侧「偏移」工具（或在命令栏输入 O 10 直接设定间距 10mm）。',
      '在画布顶部偏移面板中设置偏移距离（mm），可勾选「闭合轮廓整圈偏移」与「附加参数约束」。',
      '将鼠标悬停在目标直线、圆或圆弧的期望偏移一侧，确认天青色虚线预览后单击生成。',
    ],
    constraintNotes: [
      '开启「附加参数约束」时，偏移直线会自动绑定平行 + 间距尺寸，偏移圆会自动绑定同心 + 半径尺寸。',
      '整圈内偏移若间距过大导致轮廓翻转坍缩，系统会自动拦截预览并提示调小间距。',
    ],
    tips: [
      '先绘制外轮廓矩形，再开启「整圈偏移」向内偏移壁厚，即可一秒生成箱体/边框双层轮廓。',
    ],
    relatedShortcuts: [
      { keys: [TOOL_SHORTCUTS.OFFSET], action: '启动等距偏移工具' },
      { keys: ['Esc'], action: '退出偏移工具' },
    ],
  },
  {
    id: 'ROTATE',
    group: 'modify',
    toolMode: 'ROTATE',
    name: '旋转图元',
    shortLabel: '旋转',
    shortcut: TOOL_SHORTCUTS.ROTATE,
    summary: '绕指定基准点拖拽或精确输入角度，刚性旋转零件或局部选区',
    overview:
      '支持在保持零件几何形状与尺寸约束不变的前提下，绕固定基准点或任意指定中心旋转整个零件或已选图元。内置智能约束转换引擎，彻底解决传统参数化草图因水平/竖直约束锁死而无法旋转的痛点。',
    steps: [
      '（可选）先在「选择」模式下选中要旋转的部分图元；若未选中任何图元，系统默认对全部可见且未锁定的图元执行整体旋转。',
      '按 Q 键或点击左侧「旋转」工具，系统自动将已固定基准点（如 P1）设为默认旋转中心，并在画布上方弹出旋转控制面板。',
      '如需更换旋转中心，点击面板中的「重选中心点」后在画布上点击任意点或坐标位置。',
      '直接在画布上拖动旋转手柄预览，或在面板输入精确角度（如 +30°、-45°、90°）并确认即可完成。',
    ],
    constraintNotes: [
      '旋转 90°/270° 时，系统自动将水平与竖直约束无损互换，继续保持完全约束（DOF = 0）。',
      '旋转任意非正交角度（如 30°）时，系统自动将绝对水平/竖直约束转换为等价的相对「平行/垂直」约束，确保零件刚性不散架。',
      '位于已锁定或隐藏图层上的图元会自动跳过，避免破坏基准层。',
    ],
    tips: [
      '正角度为逆时针旋转，负角度为顺时针旋转；旋转完成后可按 Ctrl+Z 一键撤回。',
    ],
    relatedShortcuts: [
      { keys: [TOOL_SHORTCUTS.ROTATE], action: '启动旋转工具' },
      { keys: ['Enter'], action: '确认执行当前旋转角度' },
      { keys: ['Esc'], action: '退出旋转工具' },
    ],
  },
  {
    id: 'MIRROR',
    group: 'modify',
    toolMode: 'MIRROR',
    name: '镜像图元',
    shortLabel: '镜像',
    shortcut: TOOL_SHORTCUTS.MIRROR,
    summary: '选定图元与构造对称轴，生成带对称/等长约束的参数化镜像',
    overview:
      '专为对称机械结构设计：只需绘制半边轮廓并指定一条构造线作为对称轴，系统即可批量生成镜像直线、圆与圆弧，并自动附加对称（SYMMETRIC）与等径（EQUAL）约束，实现改一侧、另一侧实时联动。',
    steps: [
      '按 W 键或点击「镜像」工具进入参数化镜像模式（工具面板会悬浮在画布上方）。',
      '第 1 步「选图元」：点击或框选需要镜像的一个或多个源图元。',
      '第 2 步「选对称轴」：点击画布上已有的构造直线作为对称轴；若尚未绘制，可直接点击面板里的「生成竖直轴」或「生成水平轴」一键创建（自动归入中心线图层）。',
      '画布上实时显示紫色虚线镜像预览，点击「执行镜像」或按 Enter 确认生成。',
    ],
    constraintNotes: [
      '落在对称轴上的端点会自动融合共享（无重影断口），其余对称端点自动添加「对称」约束，镜像圆与圆弧自动添加「相等」约束。',
      '若选中的普通直线被指定为对称轴，系统会自动将其转为构造线属性（点划线）。',
    ],
    tips: [
      '可先按 U 键将任意直线转为构造线，再使用镜像工具选取。',
      '镜像完成后修改原始一侧的任何长度或孔径，镜像侧会同步参数化更新。',
    ],
    relatedShortcuts: [
      { keys: [TOOL_SHORTCUTS.MIRROR], action: '启动参数化镜像工具' },
      { keys: [CONSTRUCTION_TOGGLE_SHORTCUT], action: '将所选直线切换为构造线对称轴' },
      { keys: ['Enter'], action: '确认执行镜像' },
    ],
  },
  {
    id: 'ARRAY',
    group: 'modify',
    toolMode: 'ARRAY',
    name: '矩阵阵列',
    shortLabel: '阵列',
    shortcut: TOOL_SHORTCUTS.ARRAY,
    summary: '按行列数与 X/Y 间距批量克隆图元，自动附加位置偏移约束并成组',
    overview:
      '用于快速创建散热孔阵列、法兰安装孔矩阵或重复槽口结构。系统在克隆几何的同时，自动施加满秩无冗余的「位置偏移 (OFFSET)」与「等径 (EQUAL)」约束，并在右侧「特征树」中组织为可随时调整间距的「阵列组合」。',
    steps: [
      '先选中要阵列的一个或多个基准图元（支持直线、圆、圆弧），或进入工具后再点选/框选。',
      '按 Z 键或点击左侧「阵列」工具，在顶部悬浮面板中设置行数、列数、X 方向列距（mm）与 Y 方向行距（mm）。',
      '实时观察画布上的天青色虚线阵列预览（支持输入负间距向反方向排布），确认无误后点击「执行阵列」或按 Enter。',
    ],
    constraintNotes: [
      '开启「自动添加参数化位置约束」后，克隆体不会增加多余自由度（保持原 DOF），且修改源孔直径或拖拽源位置时全部阵列副本实时同步。',
      '完成后在右侧「特征树」中显示为独立「阵列组合」节点，可直接在节点内实时修改 X/Y 间距、折叠查看成员或一键解散。',
    ],
    tips: [
      '单次阵列行列上限各为 8（最多 64 个实例），支持同时阵列多条线与圆构成的复合特征。',
    ],
    relatedShortcuts: [
      { keys: [TOOL_SHORTCUTS.ARRAY], action: '启动矩阵阵列工具' },
      { keys: ['Enter'], action: '确认生成矩阵阵列' },
      { keys: ['Esc'], action: '取消并退出阵列预览' },
    ],
  },
  {
    id: 'CHAMFER',
    group: 'modify',
    toolMode: 'CHAMFER',
    name: '倒角',
    shortLabel: '倒角',
    shortcut: TOOL_SHORTCUTS.CHAMFER,
    summary: '依次点击两条相交直线，自动修剪角点并插入等距斜倒角边',
    overview:
      '用于在零件尖角处快速加工 C 倒角（如 C5、C8）。系统会自动计算两直线交点，按设定倒角距离精确截断两条原始边并插入斜边，同时保持顶点重合关系。',
    steps: [
      '按 K 键或点击左侧「倒角」工具，在画布上方悬浮栏设置所需倒角距离 C（单位 mm）。',
      '点击需要倒角转角的第一条直线（该直线高亮提示）。',
      '点击与之相交的第二条直线，系统立即完成修剪并生成斜倒角边。',
    ],
    constraintNotes: [
      '倒角会自动清理已被截断的旧角点冗余关系，并保留原有两边的方向约束；若倒角尺寸超过任意一条边的长度，系统会拦截并提示调小 C 值。',
      '位于已锁定图层上的直线受保护，不允许被倒角修剪。',
    ],
    tips: [
      '连续加工多个倒角时无需重复按 K，完成一个角后直接继续依次点选下一组相交边即可。',
    ],
    relatedShortcuts: [
      { keys: [TOOL_SHORTCUTS.CHAMFER], action: '启动倒角工具' },
      { keys: ['Ctrl', 'Z'], action: '撤销刚生成的倒角' },
    ],
  },
  {
    id: 'FILLET',
    group: 'modify',
    toolMode: 'FILLET',
    name: '倒圆角',
    shortLabel: '倒圆角',
    shortcut: TOOL_SHORTCUTS.FILLET,
    summary: '依次点击两条相交直线，自动修剪并生成相切过渡圆弧与半径约束',
    overview:
      '用于在两直线转角处生成光滑的 R 过渡圆弧（如 R6、R12）。与普通画弧不同，倒圆角会自动计算切点、修剪两条直线、插入精确圆弧，并同步建立双边相切（TANGENT）与半径（RADIUS）驱动约束。',
    steps: [
      '按 F 键或点击左侧「倒圆角」工具，在顶部参数栏输入目标圆角半径 R（单位 mm）。',
      '点击转角的第一条直线。',
      '点击与之相交的第二条直线，系统自动修剪角点并生成带 R 标注的参数化圆弧。',
    ],
    constraintNotes: [
      '自动添加的半径尺寸可随时点击修改数值，两侧直线会保持相切并随半径变化自动伸缩。',
      '若两直线平行或设定半径过大导致切点超出线段范围，系统会给出清晰冲突提示；锁定图层上的直线禁止修剪。',
    ],
    tips: [
      '配合「约束过滤」中的「T 相切」选项，可一眼检查所有圆角切点是否正确约束。',
    ],
    relatedShortcuts: [
      { keys: [TOOL_SHORTCUTS.FILLET], action: '启动倒圆角工具' },
      { keys: ['Ctrl', 'Z'], action: '撤销倒圆角操作' },
    ],
  },
  {
    id: 'BOOLEAN',
    group: 'modify',
    toolMode: 'BOOLEAN',
    name: '布尔运算（并 / 交 / 差）',
    shortLabel: '布尔',
    shortcut: TOOL_SHORTCUTS.BOOLEAN,
    summary: '选取两个重叠封闭轮廓，执行并集、交集或差集并支持半透明实时预览',
    overview:
      '支持对任意两个相交的封闭轮廓（如矩形、闭合多边形、圆或由直线与圆弧构成的复合闭环）执行精确的二维布尔合并、求交或挖孔裁剪，输出原生可编辑的直线与圆弧图元。',
    steps: [
      '按 B 键或点击左侧「布尔」工具；系统会自动识别并高亮画布中所有可用封闭轮廓。',
      '点击选择第 1 个轮廓（轮廓 A，如主体底板），再点击选择第 2 个与之重叠的轮廓（轮廓 B，如凸台圆或挖槽矩形）。',
      '在顶部悬浮栏切换「并集 (A∪B)」「交集 (A∩B)」或「差集 (A−B)」，开启左侧工具栏下方的「实时预览」开关即可在提交前以半透明虚线框预览净面积与轮廓边界。',
      '点击「执行布尔运算」提交结果，保留完整撤销历史。',
    ],
    constraintNotes: [
      '布尔结果由干净的原生 LINE / ARC 封闭环构成，支持继续进行链式布尔运算、倒圆角或点击右上角「一键自动约束」重新参数化。',
      '注意差集具有先后顺序（A − B 为用轮廓 B 裁剪轮廓 A），若结果方向相反可重新按相反顺序选取。',
    ],
    tips: [
      '左侧「布尔」按钮正下方配有独立的「实时预览」开关，推荐保持开启以便直观比对并/交/差三种形态。',
    ],
    relatedShortcuts: [
      { keys: [TOOL_SHORTCUTS.BOOLEAN], action: '启动布尔运算模式' },
      { keys: ['Esc'], action: '清除当前选中的轮廓 A / B' },
    ],
  },
  {
    id: 'DIMENSION',
    group: 'modify',
    toolMode: 'DIMENSION',
    name: '智能尺寸',
    shortLabel: '尺寸',
    shortcut: TOOL_SHORTCUTS.DIMENSION,
    summary: '点选直线、圆/弧或两条边，快速标注长度、直径、半径或夹角驱动尺寸',
    overview:
      '一键式参数化尺寸标注工具，会根据所点击的图元类型自动判断最合理的工程标注（直线长度、圆直径、圆弧半径、两直线夹角或两平行线间距），标注后数值即可反向驱动几何更新。',
    steps: [
      '按 D 键或点击左侧「尺寸」工具进入智能标注状态。',
      '点击单条直线：自动生成长度尺寸；点击圆：生成直径尺寸 (Ø)；点击圆弧：生成半径尺寸 (R)。',
      '先按住 Shift 选中两条直线（或两个端点/圆心），再使用顶部尺寸栏可添加夹角 (∠) 或中心距 (L)。',
      '标注完成后，随时点击画布上的白色尺寸标签或右侧列表中的蓝色数值即可输入新值实时驱动图形变形。',
    ],
    constraintNotes: [
      '若新增尺寸与已有约束构成过约束（冗余或矛盾），雅可比秩检测会实时拦截并标红冲突链，确保草图不崩坏。',
      '角度标注支持智能补角与反向角切换：选中或悬停角度标注时，按 I 键可在内角与补角 (180°-θ) 间反转，按 Shift+I 可切换反向优角 (360°-θ)。',
    ],
    tips: [
      '当检测到角度标注数值与视觉夹角不符时，状态栏与约束列表中会自动提示一键反转按钮。',
    ],
    relatedShortcuts: [
      { keys: [TOOL_SHORTCUTS.DIMENSION], action: '启动智能尺寸标注' },
      { keys: [ANGLE_FLIP_SHORTCUT], action: '反转角度标注方向（切换补角 180°-θ）' },
      { keys: ['Shift', ANGLE_FLIP_SHORTCUT], action: '切换反向角（360°-θ）' },
    ],
  },
  {
    id: 'UNDO',
    group: 'edit',
    toolMode: null,
    name: '撤销',
    shortLabel: '撤销',
    shortcut: 'Ctrl+Z',
    summary: '回退上一步绘图、约束、旋转、镜像、阵列、布尔或图层修改操作',
    overview:
      '位于左侧操作栏底部的历史回退按钮。eCutCAD 为每一次文档提交保存完整参数化快照，支持多步无损回退，让您在尝试复杂倒角、布尔组合或大改尺寸时零心理负担。',
    steps: [
      '点击左侧栏底部的「撤销」图标，或直接按 Ctrl+Z（macOS 为 Cmd+Z）。',
      '每点击一次回退一步状态，画布几何、约束列表、编组与图层属性同步恢复。',
    ],
    constraintNotes: [
      '撤销会完整恢复该时刻的所有约束与自由度（DOF）状态，不会遗留孤立点或断链约束。',
    ],
    tips: [
      '如果在文本框内正在输入尺寸或名称，Ctrl+Z 仅作用于输入框文字；点击画布空白处后再按即回退草图历史。',
    ],
    relatedShortcuts: [
      { keys: ['Ctrl', 'Z'], action: '撤销上一步操作' },
      { keys: ['Ctrl', 'Y'], action: '重做已撤销的操作' },
    ],
  },
  {
    id: 'REDO',
    group: 'edit',
    toolMode: null,
    name: '重做',
    shortLabel: '重做',
    shortcut: 'Ctrl+Y',
    summary: '恢复刚刚被撤销的操作步骤，支持连续多步前进对比方案',
    overview:
      '位于左侧操作栏底部「撤销」下方，用于重新应用刚刚通过「撤销」回退的操作，方便在修改前后快速来回切换对比几何形态与尺寸效果。',
    steps: [
      '在执行过至少一次「撤销」后，点击底部「重做」图标或按 Ctrl+Y（或 Ctrl+Shift+Z）。',
      '每点击一次向前恢复一步，直到最新状态。',
    ],
    constraintNotes: [
      '若在撤销后的历史节点上执行了新的绘图或约束修改，旧的未来重做分支将被新操作替换。',
    ],
    tips: [
      '常用技巧：大幅调整某个驱动尺寸或执行布尔运算后，交替按 Ctrl+Z 与 Ctrl+Y 可清晰对比变更前后的几何差异。',
    ],
    relatedShortcuts: [
      { keys: ['Ctrl', 'Y'], action: '重做下一步操作' },
      { keys: ['Ctrl', 'Shift', 'Z'], action: '重做快捷键（备用）' },
    ],
  },
  {
    id: 'DELETE',
    group: 'edit',
    toolMode: null,
    name: '删除所选',
    shortLabel: '删除',
    shortcut: 'Delete',
    summary: '安全移除当前选中的图元，自动清理关联失效约束并保护锁定图层',
    overview:
      '位于左侧操作栏最底部，用于删除当前在画布或特征树中选中的一个或多个图元。系统会自动回收不再被引用的孤立端点，并清理依赖被删图元的约束，同时严格遵守图层锁定保护规则。',
    steps: [
      '先通过点击、Shift 加选或框选选中需要移除的一个或多个图元（未选中时按钮呈禁用状态）。',
      '点击左侧栏最底部的红色垃圾桶图标，或直接按键盘 Delete / Backspace 键执行删除。',
    ],
    constraintNotes: [
      '被删除图元若属于某个编组或阵列组合，系统会自动将其从成员列表剔除；若组内剩余成员不足 2 个则自动解散该编组。',
      '若所选图元位于已锁定图层，系统会安全跳过并弹出提示，防止误删基准中心线或参考底图。',
    ],
    tips: [
      '误删图元后随时按 Ctrl+Z 即可完整找回图元及其原有约束。',
    ],
    relatedShortcuts: [
      { keys: ['Delete'], action: '删除当前所选图元' },
      { keys: ['Backspace'], action: '删除当前所选图元（备用）' },
      { keys: ['Ctrl', 'Z'], action: '撤销误删操作' },
    ],
  },
];

export function getToolGuideById(id: LeftRailGuideId): ToolGuideEntry | undefined {
  return LEFT_RAIL_TOOL_GUIDES.find((entry) => entry.id === id);
}

export function getAdjacentToolGuideId(
  currentId: LeftRailGuideId,
  direction: 'prev' | 'next'
): LeftRailGuideId {
  const idx = LEFT_RAIL_TOOL_GUIDES.findIndex((entry) => entry.id === currentId);
  if (idx < 0) return LEFT_RAIL_TOOL_GUIDES[0].id;
  const total = LEFT_RAIL_TOOL_GUIDES.length;
  const nextIdx = direction === 'next' ? (idx + 1) % total : (idx - 1 + total) % total;
  return LEFT_RAIL_TOOL_GUIDES[nextIdx].id;
}
