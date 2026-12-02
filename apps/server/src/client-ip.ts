export function clientIp(input: {
    cfConnectingIp?: string | null;
    forwardedFor?: string | null;
    socketAddress?: string | null;
}): string {
    const cf = input.cfConnectingIp?.split(',')[0]?.trim();
    if (cf) return cf;
    const forwarded = input.forwardedFor?.split(',')[0]?.trim();
    if (forwarded) return forwarded;
    const socketAddress = input.socketAddress?.trim();
    if (socketAddress) return socketAddress;
    return 'local';
}
