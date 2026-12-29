// 城市中心近似值，只用于天气格点。设备坐标仅用于本地寻找附近支持城市。
const cities = [
  ['北京',39.90,116.41],['天津',39.12,117.20],['上海',31.23,121.47],['重庆',29.56,106.55],
  ['石家庄',38.04,114.51],['太原',37.87,112.55],['呼和浩特',40.84,111.75],
  ['沈阳',41.80,123.43],['大连',38.91,121.61],['长春',43.82,125.32],['哈尔滨',45.80,126.54],
  ['南京',32.06,118.80],['苏州',31.30,120.59],['无锡',31.49,120.31],['常州',31.81,119.97],
  ['南通',31.98,120.89],['徐州',34.21,117.28],['杭州',30.27,120.15],['宁波',29.87,121.55],
  ['温州',28.00,120.70],['金华',29.08,119.65],['嘉兴',30.75,120.76],['绍兴',30.00,120.58],
  ['合肥',31.82,117.23],['芜湖',31.35,118.43],['福州',26.07,119.30],['厦门',24.48,118.09],
  ['泉州',24.87,118.68],['南昌',28.68,115.86],['济南',36.65,117.12],['青岛',36.07,120.38],
  ['烟台',37.46,121.45],['郑州',34.75,113.63],['洛阳',34.62,112.45],['武汉',30.59,114.31],
  ['宜昌',30.69,111.29],['长沙',28.23,112.94],['广州',23.13,113.26],['深圳',22.54,114.06],
  ['东莞',23.02,113.75],['佛山',23.02,113.12],['惠州',23.11,114.42],['珠海',22.27,113.58],
  ['中山',22.52,113.39],['汕头',23.35,116.68],['湛江',21.27,110.36],['南宁',22.82,108.37],
  ['桂林',25.27,110.29],['海口',20.04,110.33],['三亚',18.25,109.51],['成都',30.57,104.07],
  ['绵阳',31.47,104.68],['贵阳',26.65,106.63],['昆明',25.04,102.71],['拉萨',29.65,91.12],
  ['西安',34.34,108.94],['兰州',36.06,103.83],['西宁',36.62,101.78],['银川',38.49,106.23],
  ['乌鲁木齐',43.83,87.62],['香港',22.32,114.17],['澳门',22.20,113.54],['台北',25.04,121.56]
]
function nearest(lat, lon) {
  if (![lat,lon].every(Number.isFinite) || Math.abs(lat)>90 || Math.abs(lon)>180) return ''
  let best = 50
  let city = ''
  for (const [name,y,x] of cities) {
    const km=111.2*Math.hypot(lat-y,(lon-x)*Math.cos(lat*Math.PI/180))
    if (km < best) { best=km; city=name }
  }
  return city
}
const names = cities.map(c=>c[0])
function url(city) {
  const match = cities.find(c => c[0] === city)
  if (!match) throw Error('请从支持的城市选择')
  return 'https://api.open-meteo.com/v1/forecast?latitude='+match[1]+'&longitude='+match[2]+
    '&current=temperature_2m,relative_humidity_2m&timeformat=unixtime&timezone=Asia%2FShanghai&forecast_days=1'
}
function validWeather(w, now=Date.now()) {
  return !!w && names.includes(w.city) && Number.isFinite(w.temp) && w.temp>=-60 && w.temp<=60 &&
    Number.isFinite(w.humidity) && w.humidity>=0 && w.humidity<=100 &&
    Number.isFinite(w.time) && now-w.time>=-5*60000 && now-w.time<60*60000
}
function parse(city, data, now=Date.now()) {
  const row=data && data.current
  const units=data && data.current_units
  if(!row || !units || units.time!=='unixtime' || units.temperature_2m!=='°C' ||
    units.relative_humidity_2m!=='%' || !Number.isInteger(row.time)) throw Error('天气数据格式异常')
  const w={city, temp:row.temperature_2m, humidity:row.relative_humidity_2m, time:row.time*1000}
  if(!validWeather(w,now)) throw Error('天气数据无效或已过期')
  return w
}
function describe(w) {
  if(!w) return '未使用天气'
  return w.city+' · '+w.temp+'℃ · 湿度 '+w.humidity+'% · '+new Date(w.time+28800000).toISOString().slice(11,16)
}
// 手动选城、模糊定位都只能走白名单，且必须由用户确认后再调用。
function request(city) {
  return new Promise((resolve,reject)=>{
    wx.request({
      url:url(city),timeout:6000,
      success(res) {
        try{
          if(res.statusCode!==200)throw Error('天气请求失败')
          resolve(parse(city,res.data))
        }catch(err){reject(err)}
      },
      fail:reject
    })
  })
}
module.exports={names,nearest,url,parse,validWeather,describe,request}
