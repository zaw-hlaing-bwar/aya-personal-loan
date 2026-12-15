import { ProductConfig } from '../../models/ProductConfig.js';
import { AppError } from '../../common/errors.js';
import { ProductParams } from './productConfig.schema.js';

export interface ActiveConfig {
  id: string;
  version: number;
  params: ProductParams;
}

export async function getActiveConfig(productCode = 'PL'): Promise<ActiveConfig> {
  const cfg = await ProductConfig.findOne({ productCode, status: 'ACTIVE' }).lean();
  if (!cfg) throw new AppError(503, 'NO_CONFIG', `No active product configuration for ${productCode}. Run the seed script.`);
  return { id: String(cfg._id), version: cfg.version, params: cfg.params as ProductParams };
}
