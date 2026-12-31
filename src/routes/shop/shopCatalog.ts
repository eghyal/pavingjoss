export const visibleProduct = `i.deleted_at IS NULL
          AND ((i.type IN ('FINISHED', 'FINISH_GOOD', 'FINISH_GOODS')) OR (i.item_code LIKE 'FG - %' OR i.item_code LIKE 'FG-%'))
          AND (i.type != 'MACHINE' OR i.type IS NULL) AND (i.item_code NOT LIKE 'MC - %' AND i.item_code NOT LIKE 'MC-%')
          AND COALESCE(i.is_published_shop, 1) = 1`;

export const shopPromotionSql = `CASE WHEN COALESCE(i.shop_availability_type, 'AUTO') != 'MAKE_TO_ORDER'
  AND i.shop_promo_price > 0 AND i.shop_promo_price < i.unit_price THEN i.shop_promo_price ELSE 0 END`;

export const cartProductSql = `SELECT i.id,i.item_code,i.name,i.uom,i.unit_price,
  i.shop_moq as moq,i.shop_weight_kg,i.shop_availability_type as availability_type,
  i.shop_image_url as image_url, ${shopPromotionSql} AS promo_price,
  COALESCE(inv.available_qty,0) AS available_qty
  FROM items i LEFT JOIN inventory inv ON inv.item_id=i.id
  WHERE i.id=? AND ${visibleProduct}`;
