import {
  ControlTimers,
  fieldParams,
  numberParam,
  onParam,
  serveMockCloud,
  type MockCloudControls,
  type MockCloudPanel,
  type PanelDevice,
} from '../../../../../../test/helpers/mockCloud/mockCloudServer.ts';
import type { PetLibroReplayCloud } from './replayCloud.ts';

type Presets = PanelDevice['presets'];

/** Ready-made sensor changes by product line, in the `realInfo` fields the provider reads. */
const PRESETS: Record<string, Presets> = {
  PLAF: [
    { label: 'Food low', fields: { surplusGrain: false } },
    { label: 'Food full', fields: { surplusGrain: true } },
    { label: 'Food jammed', fields: { grainOutletState: false } },
    { label: 'Jam cleared', fields: { grainOutletState: true } },
    { label: 'On battery', fields: { powerMode: 2, electricQuantity: 40 } },
    { label: 'On mains', fields: { powerMode: 1 } },
    { label: 'Desiccant due', fields: { remainingDesiccantDays: 0 } },
    { label: 'Fresh desiccant', fields: { remainingDesiccantDays: 30 } },
  ],
  PLWF: [
    { label: 'Water low', fields: { weightPercent: 8 } },
    { label: 'Water full', fields: { weightPercent: 95 } },
    { label: 'Filter due', fields: { remainingReplacementDays: 0 } },
    { label: 'Clean due', fields: { remainingCleaningDays: 0 } },
  ],
  PLLB: [
    { label: 'Litter low', fields: { warehouseSurplusGrain: 'LOW' } },
    { label: 'Litter refilled', fields: { warehouseSurplusGrain: 'GOOD' } },
    { label: 'Bin full', fields: { rubbishFullState: true } },
    { label: 'Bin emptied', fields: { rubbishFullState: false } },
    { label: 'Bin out', fields: { rubbishInplaceState: false } },
    { label: 'Bin back', fields: { rubbishInplaceState: true } },
    { label: 'Door error', fields: { barnDoorError: true } },
    { label: 'Stopped working', fields: { deviceStoppedWorking: true } },
    {
      label: 'Clear faults',
      fields: { barnDoorError: false, deviceStoppedWorking: false },
    },
  ],
};

/** The control panel's view of the replay cloud: devices by serial, edited through `real-info`. */
export function petLibroPanel(cloud: PetLibroReplayCloud): MockCloudPanel {
  return {
    title: 'PETLIBRO',
    devices: () =>
      cloud.devices().map((device) => ({
        id: device.sn,
        name: device.name,
        model: device.productIdentifier,
        onAccount: device.onAccount,
        online: device.online,
        fields: device.realInfo,
        presets: PRESETS[device.productIdentifier.slice(0, 4)] ?? [],
        actions: device.dispenses ? ['dispense'] : [],
      })),
    fieldsControl: 'real-info',
    accountControl: 'account',
    onlineControl: 'online',
    baseUrlEnv: 'PETLIBRO_API_BASE_URL',
  };
}

/** PetLibro's scenario switches, by the name the control route and CLI use. */
export function petLibroControls(
  cloud: PetLibroReplayCloud,
  timers: ControlTimers,
): MockCloudControls {
  return {
    dispense: {
      label: 'Dispense',
      device: 'sn',
      params: [{ name: 'portions', kind: 'number', placeholder: 'portions' }],
      run: (params) => {
        const sn = params.get('sn') ?? undefined;
        cloud.dispense({ sn, portions: numberParam(params, 'portions') });
        return `dispensed on ${sn ?? 'every feeder'}`;
      },
    },
    'dispense-every': {
      label: 'Dispense every (0 stops)',
      params: [{ name: 'minutes', kind: 'number', placeholder: 'minutes' }],
      run: (params) => {
        const sn = params.get('sn') ?? undefined;
        const minutes = numberParam(params, 'minutes') ?? 0;
        const portions = numberParam(params, 'portions');
        timers.every('dispense', minutes, () =>
          cloud.dispense({ sn, portions }),
        );
        if (minutes <= 0) return 'stopped dispensing';
        return `dispensing every ${minutes} min on ${sn ?? 'every feeder'}`;
      },
    },
    offline: {
      label: 'Offline for',
      device: 'sn',
      params: [{ name: 'minutes', kind: 'number', placeholder: 'minutes' }],
      run: (params) => {
        const target = params.get('sn') ?? cloud.serials[0];
        if (!target) return undefined;
        cloud.setOnline(target, false);
        const minutes = numberParam(params, 'minutes');
        if (minutes == null) return `${target} offline`;
        timers.after(minutes, () => cloud.setOnline(target, true));
        return `${target} offline for ${minutes} min`;
      },
    },
    online: {
      label: 'Online',
      device: 'sn',
      toggle: true,
      run: (params) => {
        const target = params.get('sn') ?? cloud.serials[0];
        if (!target) return undefined;
        cloud.setOnline(target, onParam(params));
        return `${target} ${onParam(params) ? 'online' : 'offline'}`;
      },
    },
    account: {
      label: 'On the account',
      device: 'sn',
      toggle: true,
      run: (params) => {
        const sn = params.get('sn');
        if (!sn) return undefined;
        cloud.setOnAccount(sn, onParam(params));
        return `${sn} ${onParam(params) ? 'added to' : 'removed from'} the account`;
      },
    },
    'real-info': {
      label: 'Set fields',
      device: 'sn',
      run: (params) => {
        const sn = params.get('sn');
        if (!sn) return undefined;
        const fields = fieldParams(params, 'sn');
        cloud.setRealInfo(sn, fields);
        return `${sn} realInfo ${JSON.stringify(fields)}`;
      },
    },
    reshape: {
      label: 'Reshape records',
      toggle: true,
      isOn: () => cloud.state().reshaped === true,
      run: (params) => {
        cloud.setReshaped(onParam(params));
        return `reshaped work records ${onParam(params) ? 'on' : 'off'}`;
      },
    },
    'refuse-commands': {
      label: 'Refuse commands',
      toggle: true,
      isOn: () => cloud.state().refusingCommands === true,
      run: (params) => {
        cloud.setRefusingCommands(onParam(params));
        return `refusing commands ${onParam(params) ? 'on' : 'off'}`;
      },
    },
    'refuse-login': {
      label: 'Refuse login',
      toggle: true,
      isOn: () => cloud.state().refusingLogin === true,
      run: (params) => {
        cloud.setRefusingLogin(onParam(params));
        return `refusing login ${onParam(params) ? 'on' : 'off'}`;
      },
    },
  };
}

/** The replay cloud over HTTP, for tests that go through a real socket. */
export async function serveReplayCloud(
  cloud: PetLibroReplayCloud,
  options: { port?: number } = {},
) {
  const timers = new ControlTimers();
  return serveMockCloud(
    {
      handle: cloud.handle,
      state: cloud.state,
      controls: petLibroControls(cloud, timers),
      panel: petLibroPanel(cloud),
    },
    { port: options.port, timers },
  );
}
