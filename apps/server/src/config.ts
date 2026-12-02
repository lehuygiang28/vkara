/** Room experiments stay off unless the process is started with the flag. */
export function experimentsEnabledFromEnv(raw = process.env.VKARA_EXPERIMENTS): boolean {
    const value = raw?.trim().toLowerCase();
    return value === '1' || value === 'true' || value === 'yes';
}
