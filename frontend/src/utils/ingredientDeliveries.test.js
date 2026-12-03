import {
  getRemainingVerifiedDeliveryIngredients,
  groupVerifiedIngredientDeliveries
} from './ingredientDeliveries';
import { calculateRecipeProductionEstimate, DEFAULT_MEDICINE_RECIPES } from './medicineRecipes';

describe('verified ingredient delivery groups', () => {
  test('combines quantities from suppliers for the same medicine request', () => {
    const groups = groupVerifiedIngredientDeliveries([
      {
        id: 'delivery-ap',
        lowStockRequestId: 'medicine-request',
        supplierName: 'AP Ratnayaka',
        deliveryReport: { deliveredDate: '2026-11-30' },
        deliveryVerification: {
          verifiedAt: { toMillis: () => 2 },
          ingredients: [{ name: 'අරළු ගෙඩි', quantity: 100, unit: 'g' }]
        }
      },
      {
        id: 'delivery-rn',
        lowStockRequestId: 'medicine-request',
        supplierName: 'RN Kumara',
        deliveryReport: { deliveredDate: '2026-11-29' },
        deliveryVerification: {
          verifiedAt: { toMillis: () => 1 },
          ingredients: [
            { name: 'අරළු ගෙඩි', quantity: 1, unit: 'kg' },
            { name: 'බුළු ගෙඩි', quantity: 788, unit: 'g' }
          ]
        }
      }
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0].supplierNames).toEqual(['AP Ratnayaka', 'RN Kumara']);
    expect(groups[0].deliveredDate).toBe('2026-11-30');
    expect(groups[0].ingredients.map(({ name, quantity, unit }) => [name, quantity, unit]))
      .toEqual([
        ['අරළු ගෙඩි', 1100, 'g'],
        ['බුළු ගෙඩි', 788, 'g']
      ]);
  });

  test('keeps ingredients from separate medicine requests in separate groups', () => {
    const groups = groupVerifiedIngredientDeliveries([
      {
        id: 'delivery-one',
        lowStockRequestId: 'request-one',
        deliveryVerification: {
          ingredients: [{ name: 'Ingredient', quantity: 20, unit: 'g' }]
        }
      },
      {
        id: 'delivery-two',
        lowStockRequestId: 'request-two',
        deliveryVerification: {
          ingredients: [{ name: 'Ingredient', quantity: 30, unit: 'g' }]
        }
      }
    ]);

    expect(groups.map(({ id, ingredients }) => [id, ingredients[0].quantity]))
      .toEqual([['request-one', 20], ['request-two', 30]]);
  });

  test('estimates half-bottle production from corrected Admin-verified supplier quantities', () => {
    const recipe = DEFAULT_MEDICINE_RECIPES.find((item) => item.id === 'med-1-half-bottle');
    const [deliveryGroup] = groupVerifiedIngredientDeliveries([{
      id: 'delivery-mnp',
      lowStockRequestId: 'medicine-request',
      deliveryVerification: {
        ingredients: [
          { name: 'වැල්මී මුල්', quantity: 1000, unit: 'g' },
          { name: 'වදකහ', quantity: 800, unit: 'g' },
          { name: 'ඉඟුරු', quantity: 189, unit: 'g' },
          { name: 'තිප්පිලි', quantity: 500, unit: 'g' }
        ]
      }
    }]);

    expect(calculateRecipeProductionEstimate(recipe, deliveryGroup.ingredients).possibleQuantity).toBe(18);
  });

  test('limits production to this request deliveries and subtracts already-produced ingredients', () => {
    const recipe = DEFAULT_MEDICINE_RECIPES.find((item) => item.id === 'med-2-pill');
    const deliveryGroup = {
      ingredients: recipe.ingredients.map((ingredient) => ({
        ...ingredient,
        quantity: ingredient.quantity * 14
      }))
    };

    expect(calculateRecipeProductionEstimate(
      recipe,
      getRemainingVerifiedDeliveryIngredients(deliveryGroup, recipe, 0)
    ).possibleQuantity).toBe(14);
    expect(calculateRecipeProductionEstimate(
      recipe,
      getRemainingVerifiedDeliveryIngredients(deliveryGroup, recipe, 5)
    ).possibleQuantity).toBe(9);
  });
});
