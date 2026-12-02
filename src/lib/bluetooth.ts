import { AROGYAM_SERVICE_UUID, AROGYAM_DATA_CHAR_UUID, BandReading } from '@/config/bluetooth';

interface BluetoothCharacteristic {
  addEventListener(type: string, listener: (event: Event) => void): void;
  startNotifications(): Promise<void>;
}

interface BluetoothService {
  getCharacteristic(characteristic: string): Promise<BluetoothCharacteristic>;
}

interface BluetoothGatt {
  connect(): Promise<BluetoothGatt>;
  getPrimaryService(service: string): Promise<BluetoothService>;
  connected: boolean;
  disconnect(): void;
}

interface BluetoothDevice {
  gatt: BluetoothGatt;
  addEventListener(type: 'gattserverdisconnected', listener: () => void): void;
  removeEventListener(type: 'gattserverdisconnected', listener: () => void): void;
}

interface BluetoothNavigator {
  bluetooth: {
    requestDevice(options: unknown): Promise<BluetoothDevice>;
  };
}

/**
 * Connect to the Arogyam health band via Web Bluetooth.
 * Returns a function to disconnect, or null if unsupported.
 */
export async function connectBand(onReading: (reading: BandReading) => void, onDisconnected?: () => void): Promise<(() => void) | null> {
  if (!('bluetooth' in navigator)) return null;
  try {
    const nav = navigator as unknown as BluetoothNavigator;
    const device = await nav.bluetooth.requestDevice({
      filters: [{ services: [AROGYAM_SERVICE_UUID] }],
      optionalServices: ['heart_rate', 'blood_pressure', 'health_thermometer', 'battery_service'],
    });
    const server = await device.gatt.connect();
    const service = await server.getPrimaryService(AROGYAM_SERVICE_UUID);
    const characteristic = await service.getCharacteristic(AROGYAM_DATA_CHAR_UUID);
    const handleDisconnected = () => onDisconnected?.();
    device.addEventListener('gattserverdisconnected', handleDisconnected);
    characteristic.addEventListener('characteristicvaluechanged', (event: Event) => {
      const target = event.target as unknown as { value: DataView };
      const decoder = new TextDecoder();
      const view = target.value;
      const json = decoder.decode(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
      try {
        const reading = JSON.parse(json) as Partial<BandReading>;
        const limits: Record<keyof BandReading, [number, number]> = { hr: [20, 250], sys: [40, 300], dia: [20, 200], temp: [25, 50], steps: [0, 200000], water: [0, 20000], sleep: [0, 24], dist: [0, 1000] };
        const entries = Object.entries(reading) as [keyof BandReading, unknown][];
        if (!entries.length || entries.some(([key, value]) => !Object.prototype.hasOwnProperty.call(limits, key) || typeof value !== 'number' || !Number.isFinite(value) || value < limits[key][0] || value > limits[key][1])) return;
        if ((reading.sys === undefined) !== (reading.dia === undefined)) return;
        if ((reading.steps !== undefined && !Number.isInteger(reading.steps)) || (reading.water !== undefined && !Number.isInteger(reading.water))) return;
        onReading(reading as BandReading);
      } catch { /* ignore malformed frame */ }
    });
    await characteristic.startNotifications();
    return () => { device.removeEventListener('gattserverdisconnected', handleDisconnected); if (device.gatt.connected) device.gatt.disconnect(); };
  } catch {
    return null;
  }
}

/** Generate a realistic simulated reading every 3 seconds for demo mode. */
export function simulatedReading(): BandReading {
  return {
    hr: 68 + Math.floor(Math.random() * 13),
    sys: 118 + Math.floor(Math.random() * 8),
    dia: 78 + Math.floor(Math.random() * 6),
    temp: Number((36.4 + Math.random() * 0.4).toFixed(1)),
    steps: 3200 + Math.floor(Math.random() * 600),
    water: 400 + Math.floor(Math.random() * 200),
    sleep: Number((6.8 + Math.random() * 0.8).toFixed(1)),
    dist: Number((2.2 + Math.random() * 0.5).toFixed(1)),
  };
}
