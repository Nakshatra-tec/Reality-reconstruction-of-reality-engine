/// <reference lib="webworker" />

import { PLYLoader } from "three/examples/jsm/loaders/PLYLoader.js";

type AttributePayload = {
  buffer: ArrayBuffer;
  itemSize: number;
  normalized: boolean;
  constructorName: string;
};

self.onmessage = (event: MessageEvent<ArrayBuffer>) => {
  try {
    const geometry = new PLYLoader().parse(event.data);
    const attributes: Record<string, AttributePayload> = {};
    const transfer: Transferable[] = [];

    for (const [name, attribute] of Object.entries(geometry.attributes)) {
      const array = attribute.array.slice();
      attributes[name] = {
        buffer: array.buffer as ArrayBuffer,
        itemSize: attribute.itemSize,
        normalized: attribute.normalized,
        constructorName: array.constructor.name,
      };
      transfer.push(array.buffer as ArrayBuffer);
    }

    let index: AttributePayload | null = null;
    if (geometry.index) {
      const array = geometry.index.array.slice();
      index = {
        buffer: array.buffer as ArrayBuffer,
        itemSize: 1,
        normalized: false,
        constructorName: array.constructor.name,
      };
      transfer.push(array.buffer as ArrayBuffer);
    }

    self.postMessage({ attributes, index }, transfer);
    geometry.dispose();
  } catch (error) {
    self.postMessage({
      error: error instanceof Error ? error.message : "The point-cloud file could not be parsed.",
    });
  }
};
