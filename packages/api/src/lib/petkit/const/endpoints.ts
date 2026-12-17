export const PETKIT_BASE_URLS = {
  passport: 'https://passport.petkt.com/',
  china: 'https://api.petkit.cn/6/',
} as const;

export const PETKIT_API_PATHS = {
  regionServers: 'v1/regionservers',
  login: 'user/login',
  loginCode: 'user/sendcodeforquicklogin',
  refreshSession: 'user/refreshsession',
  userDetails: 'user/details2',
  iotDeviceInfo: 'user/iotDeviceInfo',
  iotDeviceInfoV2: 'user/iotDeviceInfo_v2',
  familyList: 'group/family/list',
  deviceRoster: 'discovery/device_roster_v2',
  deviceRosterLegacy: 'discovery/device_roster',
  deviceCatalog: 'device/getPetkitDevices',
  liveFeed: 'start/live',
  deviceDetail: 'device_detail',
  foodAdded: 'added',
  deviceRecords: 'getDeviceRecord',
  deviceRecordsRelease: 'getDeviceRecordRelease',
  petOutGraph: 'getPetOutGraph',
  dailyFeed: 'dailyFeeds',
  dailyFeedAndEat: 'dailyFeedAndEat',
  cloudVideo: 'cloud/video',
} as const;
