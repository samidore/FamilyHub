/** Shared labels for the server-rendered daycare cards and comparison view. */
export const halfDayLabels = {
  published: '官网已公布半日', lead: '有半日线索 · 待校方确认', unknown: '半日待确认',
  'not-offered': '校方明确无半日', conflicting: '年龄 / 时段信息冲突',
};
export const cameraLabels = {
  'parent-live': '家长实时观看', 'legacy-live': '旧版官网提到直播 · 待复核',
  'request-only': '仅申请查看录像', 'staff-only': '仅确认员工监控', unknown: '家长权限待确认',
};
export const focusLabels = {
  reference: '参考基线', 'verify-schedule': '先核实半日安排', 'half-day': '半日方案已公布',
  'verify-care': '先核实照护与整改',
  older: '较大年龄再考虑', research: '仍需补齐资料',
};
export const dimensionLabels = {
  activities: '活动与一天的内容', teachers: '老师与班级', indoor: '室内设施', outdoor: '户外与大运动',
  food: '饮食与菜单', care: '照护与适应', screens: '屏幕使用', cost: '费用与合约', availability: '名额与入学',
};
export const comparisonLabels = {
  halfDay: '半日安排与年龄', camera: '家长摄像头权限', licensing: '执照与官方记录', ...dimensionLabels,
};
