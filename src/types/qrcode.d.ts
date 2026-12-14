// qrcode no trae tipos propios; sólo se usa toDataURL (vouchers.service.ts).
declare module 'qrcode' {
  const QRCode: {
    toDataURL(text: string, opts?: { width?: number; margin?: number }): Promise<string>;
  };
  export default QRCode;
}
