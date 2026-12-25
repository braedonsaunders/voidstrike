interface BatteryManager extends EventTarget {
  charging: boolean;
}

let isDischarging = false;

/** Only some browsers tell. Where nobody knows, there is no battery. */
export function watchBattery(): void {
  const { getBattery } = navigator as { getBattery?: () => Promise<BatteryManager> };
  getBattery
    ?.call(navigator)
    .then((battery) => {
      const update = (): void => {
        isDischarging = !battery.charging;
      };
      update();
      battery.addEventListener('chargingchange', update);
    })
    .catch(() => undefined);
}

export function isOnBattery(): boolean {
  return isDischarging;
}
