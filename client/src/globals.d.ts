declare module "*.css";
declare module "*.jpg";
declare module "*.png";
declare module "*.svg" {
  const src: string;
  export default src;
}
declare module "qrcode" {
  const QRCode: {
    toDataURL: (
      text: string,
      opts?: { width?: number; margin?: number; errorCorrectionLevel?: string },
    ) => Promise<string>;
  };
  export default QRCode;
}
