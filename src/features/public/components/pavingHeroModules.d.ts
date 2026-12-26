declare module "vanta/dist/vanta.fog.min" {
  export default function fog(options: {
    el: HTMLElement;
    THREE: typeof import("three");
    mouseControls: boolean;
    touchControls: boolean;
    gyroControls: boolean;
    highlightColor: number;
    midtoneColor: number;
    lowlightColor: number;
    baseColor: number;
    blurFactor: number;
    speed: number;
    zoom: number;
    scale: number;
    minHeight: number;
    minWidth: number;
  }): { destroy(): void; renderer?: { dispose(): void; forceContextLoss(): void } };
}

declare module "lottie-web/build/player/lottie_light" {
  export { default } from "lottie-web";
}
