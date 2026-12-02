import { convertIngredientQuantity } from './medicineRecipes';

export const groupVerifiedIngredientDeliveries = (deliveries = []) => {
  const groups = new Map();

  deliveries.forEach((delivery) => {
    const ingredients = delivery.deliveryVerification?.ingredients;
    if (!Array.isArray(ingredients) || ingredients.length === 0) return;

    const requestId = delivery.lowStockRequestId || delivery.id;
    let group = groups.get(requestId);
    if (!group) {
      group = {
        id: requestId,
        supplierNames: [],
        deliveredDate: '',
        verifiedAt: null,
        ingredients: []
      };
      groups.set(requestId, group);
    }

    const supplierName = delivery.supplierName || 'Supplier';
    if (!group.supplierNames.includes(supplierName)) group.supplierNames.push(supplierName);
    const deliveredDate = delivery.deliveryReport?.deliveredDate || '';
    if (deliveredDate > group.deliveredDate) group.deliveredDate = deliveredDate;

    const verifiedAt = delivery.deliveryVerification.verifiedAt;
    if (
      verifiedAt &&
      (!group.verifiedAt ||
        (verifiedAt.toMillis?.() || 0) > (group.verifiedAt.toMillis?.() || 0))
    ) {
      group.verifiedAt = verifiedAt;
    }

    ingredients.forEach((ingredient) => {
      const quantity = Number(ingredient.quantity);
      if (!Number.isFinite(quantity) || quantity <= 0) return;

      const nameKey = String(ingredient.name || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase();
      const unit = String(ingredient.unit || '').trim();
      const existing = group.ingredients.find((item) => {
        if (item.nameKey !== nameKey) return false;
        if (!item.unit || !unit || item.unit.toLocaleLowerCase() === unit.toLocaleLowerCase()) {
          return true;
        }
        return convertIngredientQuantity(1, unit, item.unit) !== null;
      });

      if (!existing) {
        group.ingredients.push({
          name: ingredient.name,
          nameKey,
          quantity,
          unit
        });
        return;
      }

      const quantityInExistingUnit =
        !existing.unit ||
        !unit ||
        existing.unit.toLocaleLowerCase() === unit.toLocaleLowerCase()
          ? quantity
          : convertIngredientQuantity(quantity, unit, existing.unit);
      if (quantityInExistingUnit !== null) {
        existing.quantity += quantityInExistingUnit;
        existing.unit = existing.unit || unit;
      }
    });
  });

  return Array.from(groups.values()).sort((left, right) =>
    (right.verifiedAt?.toMillis?.() || 0) - (left.verifiedAt?.toMillis?.() || 0)
  );
};

export const getRemainingVerifiedDeliveryIngredients = (group, recipe, producedQuantity = 0) => {
  const produced = Number(producedQuantity);
  const safeProduced = Number.isFinite(produced) && produced > 0 ? produced : 0;
  const normalize = (value) => String(value || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase();

  return (group?.ingredients || []).map((deliveredIngredient) => {
    const deliveredUnit = normalize(deliveredIngredient.unit);
    const consumedQuantity = (recipe?.ingredients || []).reduce((total, recipeIngredient) => {
      if (normalize(recipeIngredient.name) !== normalize(deliveredIngredient.name)) return total;

      const requiredPerUnit = Number(recipeIngredient.quantity);
      if (!Number.isFinite(requiredPerUnit) || requiredPerUnit <= 0) return total;

      const requiredUnit = normalize(recipeIngredient.unit);
      const requiredQuantity = requiredPerUnit * safeProduced;
      const convertedQuantity = convertIngredientQuantity(
        requiredQuantity,
        recipeIngredient.unit,
        deliveredIngredient.unit
      );
      if (convertedQuantity !== null) return total + convertedQuantity;
      return requiredUnit === deliveredUnit ? total + requiredQuantity : total;
    }, 0);

    return {
      ...deliveredIngredient,
      quantity: Math.max(0, Number(deliveredIngredient.quantity) - consumedQuantity)
    };
  }).filter((ingredient) => ingredient.quantity > 0);
};
