const assets = require('../../assets.js')
const groups = [
  ['portraits','人物'],['food','菜品'],['spot','手绘'],['empty','空状态'],['icons','图标']
].map(([key,title]) => ({
  key, title,
  items: assets.filter(row => row[0] === key).map(([, label, src]) => ({label,src}))
}))
const meals = [
  ['beef','番茄牛肉末烩饭','牛肉末、番茄、米饭',20],
  ['egg','番茄鸡蛋盖饭','番茄、鸡蛋、米饭',15],
  ['chicken','香菇鸡腿肉焖饭','香菇、鸡腿肉、米饭',35],
  ['zucchini','西葫芦鸡蛋盖饭','西葫芦、鸡蛋、米饭',20]
].map(([id,title,ingredients,time]) => ({id,title,ingredients,time,src:'/assets/food/'+id+'.png'}))
Page({
  data: {groups,meals,meal:meals[0],chosen:1,open:false,errors:[],total:assets.length,loaded:0},
  openMenu() {
    this.setData({open:true,chosen:Math.max(1,meals.findIndex(m => m.id === this.data.meal.id))})
  },
  choose(e) { this.setData({chosen:Number(e.currentTarget.dataset.index)}) },
  confirm() { this.setData({meal:meals[this.data.chosen],open:false}) },
  reset() { this.setData({meal:meals[0],open:false}) },
  closeMenu() { this.setData({open:false}) },
  showName(e) {
    wx.showModal({title:e.currentTarget.dataset.name,content:e.currentTarget.dataset.path,showCancel:false})
  },
  loaded(e) {
    if(!this.seen) this.seen = new Set()
    this.seen.add(e.currentTarget.dataset.path)
    this.setData({loaded:this.seen.size})
  },
  failed(e) {
    const src=e.currentTarget.dataset.path
    if (!this.data.errors.includes(src)) this.setData({errors:this.data.errors.concat(src)})
  }
})
