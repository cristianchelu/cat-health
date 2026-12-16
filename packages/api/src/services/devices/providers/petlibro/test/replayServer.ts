import {
  ControlTimers,
  fieldParams,
  numberParam,
  onParam,
  serveFakeCloud,
  type FakeCloudControls,
} from '../../../../../../test/helpers/fakeCloud/fakeCloudServer.ts';
import type { PetLibroReplayCloud } from './replayCloud.ts';

/** PetLibro's scenario switches, by the name the control route and CLI use. */
export function petLibroControls(
  cloud: PetLibroReplayCloud,
  timers: ControlTimers,
): FakeCloudControls {
  return {
    dispense: (params) => {
      const sn = params.get('sn') ?? undefined;
      cloud.dispense({ sn, portions: numberParam(params, 'portions') });
      return `dispensed on ${sn ?? 'every feeder'}`;
    },
    'dispense-every': (params) => {
      const sn = params.get('sn') ?? undefined;
      const minutes = numberParam(params, 'minutes') ?? 0;
      const portions = numberParam(params, 'portions');
      timers.every('dispense', minutes, () => cloud.dispense({ sn, portions }));
      if (minutes <= 0) return 'stopped dispensing';
      return `dispensing every ${minutes} min on ${sn ?? 'every feeder'}`;
    },
    offline: (params) => {
      const target = params.get('sn') ?? cloud.serials[0];
      if (!target) return undefined;
      cloud.setOnline(target, false);
      const minutes = numberParam(params, 'minutes');
      if (minutes == null) return `${target} offline`;
      timers.after(minutes, () => cloud.setOnline(target, true));
      return `${target} offline for ${minutes} min`;
    },
    online: (params) => {
      const target = params.get('sn') ?? cloud.serials[0];
      if (!target) return undefined;
      cloud.setOnline(target, true);
      return `${target} online`;
    },
    'real-info': (params) => {
      const sn = params.get('sn');
      if (!sn) return undefined;
      const fields = fieldParams(params, 'sn');
      cloud.setRealInfo(sn, fields);
      return `${sn} realInfo ${JSON.stringify(fields)}`;
    },
    reshape: (params) => {
      cloud.setReshaped(onParam(params));
      return `reshaped work records ${onParam(params) ? 'on' : 'off'}`;
    },
    'refuse-login': (params) => {
      cloud.setRefusingLogin(onParam(params));
      return `refusing login ${onParam(params) ? 'on' : 'off'}`;
    },
  };
}

/** The replay cloud over HTTP, for tests that go through a real socket. */
export async function serveReplayCloud(
  cloud: PetLibroReplayCloud,
  options: { port?: number } = {},
) {
  const timers = new ControlTimers();
  return serveFakeCloud(
    {
      handle: cloud.handle,
      state: cloud.state,
      controls: petLibroControls(cloud, timers),
    },
    { port: options.port, timers },
  );
}
