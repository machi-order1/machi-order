export const staffColors = [
  ["藍","#3f51a6"],["赤茶","#ac4024"],["深緑","#327049"],["紫","#8a337e"],["青灰","#53636f"],
  ["黄土","#99651b"],["深青緑","#006e80"],["紅","#a83751"],["すみれ","#6551a1"],["海青","#256d9c"],
  ["朱","#df5835"],["桜","#ef9bac"],["山吹","#edbd43"],["若草","#a1c652"],["空","#62b7e2"],
  ["藤","#ada0d7"],["桃","#de6da5"],["珊瑚","#f29472"],["ミント","#74c9ad"],["ターコイズ","#20a4a0"],
  ["紺","#20325a"],["ぶどう","#582752"],["栗","#72503d"],["オリーブ","#737529"],["銀","#adb6bf"]
];
export function rosterColor(person) {
  return /^#[0-9a-f]{6}$/i.test(person?.shift_color || "") ? person.shift_color.toLowerCase() :
    staffColors[Math.abs(Number(person?.id)||0)%staffColors.length][1];
}
