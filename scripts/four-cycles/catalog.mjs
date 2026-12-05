// Observation periods, not collection dates, determine eligibility.
const fred = (code, name, frequency, unit, publisher) => ({
  name, frequency, unit, region: '美国', provider: 'fred', code,
  source: publisher + '（经 FRED）', url: 'https://fred.stlouisfed.org/series/' + code,
});
const price = (code, region, authority) => ({
  name: '实际住宅价格同比', frequency: 'Q', unit: '%', region, provider: 'bis', code,
  source: '国际清算银行（BIS）' + authority, url: 'https://data.bis.org/topics/RPP/BIS,WS_SPP,1.0/Q.' + code + '.R.771',
});
const adoption = (code, name) => ({
  name: name + '企业使用 AI 的比例', frequency: 'A', unit: '%', region: '欧盟', provider: 'eurostat', code,
  source: '欧盟统计局（10 人及以上企业）', url: 'https://ec.europa.eu/eurostat/databrowser/view/isoc_eb_ain2/default/table?lang=en',
});
const industry = (code, asset, name) => ({
  name, frequency: 'A', unit: '百万链式 2020 年欧元', region: '德国', provider: 'industry', code, asset,
  source: '欧盟统计局（行业固定资本形成）', url: 'https://ec.europa.eu/eurostat/databrowser/view/nama_10_a64_p5/default/table?lang=en',
});
const china = (name) => ({
  name, frequency: 'M', unit: '%', region: '中国大陆', provider: 'nbs',
  source: '国家统计局（年初至当月累计同比）', url: 'https://www.stats.gov.cn/sj/zxfb/',
});
const cloud = (code, name) => ({
  name, frequency: 'T', unit: '%', region: '美国上市云厂商', provider: 'bubble', code,
  source: 'GFRR 云厂商季度现金流汇总', url: 'bubble-watch.html',
});

export const catalog = {
  productivity: fred('OPHNFB', '非农商业部门每小时实际产出', 'Q', '指数（2017＝100）', '美国劳工统计局'),
  manufacturingAI: adoption('C', '制造业'), constructionAI: adoption('F', '建筑业'),
  technologyAI: adoption('J', '信息通信业'),
  cloudCapex: cloud('hyperscaler_capex_yoy', '四家云厂商近四季总资本开支同比'),
  cloudCash: cloud('mag4_fcf_yoy', '五家云厂商近四季资本开支占经营现金流'),
  worldPrice: price('XW', '全球报告经济体', '，购买力平价加权'),
  advancedPrice: price('5R', '发达经济体', '，官方汇总'),
  emergingPrice: price('4T', '新兴市场经济体', '，官方汇总'),
  shortRate: fred('SOFR', '担保隔夜融资利率', 'T', '%', '纽约联邦储备银行'),
  longRate: fred('DGS10', '十年期美国国债收益率', 'T', '%', '美联储'),
  manufacturingOutput: fred('IPMAN', '制造业实际产出', 'M', '指数（2017＝100，季调）', '美联储 G.17'),
  chinaPrice: price('CN', '中国大陆', '，国家统计局等'),
  usPrice: price('US', '美国', '，美国全国住宅价格'),
  nzPrice: price('NZ', '新西兰', '，新西兰储备银行／Quotable Value'),
  hkPrice: price('HK', '中国香港', '，香港官方住宅价格'),
  hkTransactions: { name: '已送交注册的住宅买卖合约', frequency: 'M', unit: '份（未季调）', region: '中国香港',
    provider: 'hk', source: '香港土地注册处', url: 'https://data.gov.hk/en-data/dataset/hk-lr-data5-landreg' },
  nzConsents: { name: '获批新住宅', frequency: 'M', unit: '套（季调）', region: '新西兰',
    provider: 'nz', source: '新西兰统计局', url: 'https://www.stats.govt.nz/topics/building/' },
  factoryEquipment: industry('C', 'N11MG', '制造业机械设备及武器系统投资'),
  builderEquipment: industry('F', 'N11MG', '建筑业机械设备及武器系统投资'),
  factorySoftware: industry('C', 'N1173G', '制造业软件和数据库投资'),
  builderSoftware: industry('F', 'N1173G', '建筑业软件和数据库投资'),
  chinaSales: china('新建商品住宅销售面积'), chinaStarts: china('住宅新开工面积'),
  chinaInvestment: china('住宅开发投资额（名义）'), chinaResales: china('二手房交易网签面积'),
  usSales: fred('HSN1F', '新建独栋住宅销量', 'M', '千套（季调年率）', '美国人口普查局与住房和城市发展部'),
  usPermits: fred('PERMIT', '私人住宅建筑许可', 'M', '千套（季调年率）', '美国人口普查局与住房和城市发展部'),
  equipment: fred('Y033RX1Q020SBEA', '实际非住宅设备投资', 'Q', '十亿链式 2017 年美元（季调年率）', '美国经济分析局'),
  orders: fred('NEWORDER', '非国防资本品新订单（不含飞机）', 'M', '百万美元（名义，季调）', '美国人口普查局'),
  utilization: fred('TCU', '工业产能利用率', 'M', '%', '美联储'),
  inventories: fred('INVCMRMTSPL', '制造与贸易企业实际库存', 'M', '百万链式 2017 年美元（季调）', '美国经济分析局／圣路易斯联储'),
  sales: fred('CMRMTSPL', '制造与贸易实际销售', 'M', '百万链式 2017 年美元（季调）', '美国经济分析局／圣路易斯联储'),
  ratio: fred('ISRATIO', '企业库存销售比', 'M', '个月（名义金额之比，季调）', '美国人口普查局'),
};
