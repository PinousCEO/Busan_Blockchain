export const DEVNET_GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
export const DEVNET_RPC = 'https://api.devnet.solana.com';
export const DEVNET_FAUCET = 'https://faucet.solana.com/';

export function checkGenesis(cluster, genesis) {
  if (cluster === 'devnet' && genesis === DEVNET_GENESIS) return;
  if (cluster === 'localnet' && genesis && genesis !== DEVNET_GENESIS &&
      !genesis.startsWith('5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp') &&
      !genesis.startsWith('4uhcVJyU9pJkvQyS88uRDiswHXSCkY3z')) return;
  throw new Error('설정한 테스트 네트워크와 RPC의 제네시스가 일치하지 않습니다.');
}

export function devnetExplorer(kind, value) {
  return value ? 'https://explorer.solana.com/' + kind + '/' + encodeURIComponent(value) + '?cluster=devnet' : null;
}
