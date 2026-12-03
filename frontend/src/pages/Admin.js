import React, { useState, useEffect } from 'react';

// Firebase Imports
import { db } from '../firebase/firebase';
import { arrayUnion, collection, doc, deleteDoc, onSnapshot, runTransaction, serverTimestamp, Timestamp, updateDoc, writeBatch } from 'firebase/firestore';
import { DEFAULT_INVENTORY_THRESHOLD, getLowStockRequestIngredients } from '../utils/inventoryStock';
import { groupVerifiedIngredientDeliveries } from '../utils/ingredientDeliveries';
import {
  calculateRecipeProductionEstimate,
  convertIngredientQuantity,
  DEFAULT_MEDICINE_RECIPES,
  ensureDefaultMedicineRecipes,
  getIngredientProductionEstimates,
  getRecipeIngredientsForRequest
} from '../utils/medicineRecipes';

// CSS File Import
import './Admin.css';

// Asset Imports
import heroBanner from '../assets/Medicine.jpg';
import SidebarAdmin from '../components/SidebarAdmin';
import RoleTopbar from '../components/RoleTopbar';

const normalizeIngredientName = (name) =>
  String(name || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase();

const getDateInputValue = (date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const getDefaultExpectedDate = () => {
  const date = new Date();
  date.setDate(date.getDate() + 10);
  return getDateInputValue(date);
};

export default function Admin() {
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [stats, setStats] = useState({ totalUsers: 0, doctors: 0, staff: 0, patients: 0 });
  const [suppliers, setSuppliers] = useState([]);
  const [supplyRequests, setSupplyRequests] = useState([]);
  const [supplierResponses, setSupplierResponses] = useState([]);
  const [inventoryItemsById, setInventoryItemsById] = useState({});
  const [ingredientStockByName, setIngredientStockByName] = useState({});
  const [medicineRecipes, setMedicineRecipes] = useState(DEFAULT_MEDICINE_RECIPES);
  const [supplierSelections, setSupplierSelections] = useState({});
  const [productionEstimates, setProductionEstimates] = useState({});
  const [estimateModalRequest, setEstimateModalRequest] = useState(null);
  const [estimateRecipeId, setEstimateRecipeId] = useState('');
  const [estimateIngredientAmounts, setEstimateIngredientAmounts] = useState([]);
  const [estimateExpectedDate, setEstimateExpectedDate] = useState('');
  const [savingEstimate, setSavingEstimate] = useState(false);
  const [acceptingRequestId, setAcceptingRequestId] = useState('');
  const [sentRequestsOpen, setSentRequestsOpen] = useState(false);
  const [expandedSentRequestId, setExpandedSentRequestId] = useState('');
  const [followUpIngredientForm, setFollowUpIngredientForm] = useState(null);
  const [sendingFollowUpRequest, setSendingFollowUpRequest] = useState(false);
  const [verifyingDeliveryId, setVerifyingDeliveryId] = useState('');

  useEffect(() => {
    const updateUserStats = (usersList) => {
        setUsers(usersList);
        setSuppliers(usersList.filter((user) => user.role === 'supplier'));

        const doctorCount = usersList.filter(u => u.role === 'doctor').length;
        const staffCount = usersList.filter(u => u.role === 'staff' || u.role === 'pharmacist' || u.role === 'ticket_counter').length;

        setStats((current) => ({
          ...current,
          totalUsers: usersList.length,
          doctors: doctorCount,
          staff: staffCount
        }));
    };

    const unsubscribeUsers = onSnapshot(
      collection(db, 'users'),
      (snapshot) => {
        const usersList = snapshot.docs.map((userDoc) => ({ id: userDoc.id, ...userDoc.data() }));
        updateUserStats(usersList);
        setLoading(false);
      },
      (error) => {
        console.error('දත්ත ලබාගැනීමේදී දෝෂයක් ඇති විය:', error);
        setLoading(false);
      }
    );

    const unsubscribePatients = onSnapshot(
      collection(db, 'patients'),
      (snapshot) => {
        setStats((current) => ({ ...current, patients: snapshot.size }));
      },
      (error) => console.error('Error fetching patients:', error)
    );
    const unsubscribeSupplyRequests = onSnapshot(
      collection(db, 'low_stock_requests'),
      (snapshot) => {
        setSupplyRequests(snapshot.docs.map((requestDoc) => ({
          id: requestDoc.id,
          ...requestDoc.data()
        })).sort((a, b) => {
          const aTime = a.createdAt?.toMillis?.() || 0;
          const bTime = b.createdAt?.toMillis?.() || 0;
          return bTime - aTime;
        }));
      },
      (error) => console.error('Error fetching low-stock supply requests:', error)
    );
    const unsubscribeSupplierResponses = onSnapshot(
      collection(db, 'supplier_requests'),
      (snapshot) => {
        setSupplierResponses(snapshot.docs.map((requestDoc) => ({
          id: requestDoc.id,
          ...requestDoc.data()
        })));
      },
      (error) => console.error('Error fetching supplier responses:', error)
    );
    const unsubscribeInventory = onSnapshot(
      collection(db, 'inventory'),
      (snapshot) => {
        setInventoryItemsById(Object.fromEntries(
          snapshot.docs.map((inventoryDoc) => [inventoryDoc.id, inventoryDoc.data()])
        ));
      },
      (error) => console.error('Error fetching medicine ingredients:', error)
    );
    const unsubscribeIngredientStock = onSnapshot(
      collection(db, 'ingredients'),
      (snapshot) => {
        const ingredientsByName = {};
        snapshot.docs.forEach((ingredientDoc) => {
          const ingredient = ingredientDoc.data();
          const nameKey = normalizeIngredientName(ingredient.name);
          if (nameKey) ingredientsByName[nameKey] = { id: ingredientDoc.id, ...ingredient };
        });
        setIngredientStockByName(ingredientsByName);
      },
      (error) => console.error('Error fetching ingredient stock quantities:', error)
    );

    return () => {
      unsubscribeUsers();
      unsubscribePatients();
      unsubscribeSupplyRequests();
      unsubscribeSupplierResponses();
      unsubscribeInventory();
      unsubscribeIngredientStock();
    };
  }, []);

  useEffect(() => {
    let active = true;
    let unsubscribeRecipes;

    const loadRecipes = async () => {
      try {
        await ensureDefaultMedicineRecipes(db);
        if (!active) return;
        unsubscribeRecipes = onSnapshot(
          collection(db, 'medicine_recipes'),
          (snapshot) => {
            setMedicineRecipes(snapshot.docs.map((recipeDoc) => ({
              id: recipeDoc.id,
              ...recipeDoc.data()
            })));
          },
          (error) => console.error('Error fetching medicine recipes:', error)
        );
      } catch (error) {
        console.error('Error initializing medicine recipes:', error);
      }
    };

    loadRecipes();
    return () => {
      active = false;
      unsubscribeRecipes?.();
    };
  }, []);

  const handleDeleteUser = async (userId) => {
    try {
      await deleteDoc(doc(db, 'users', userId));
      setUsers(users.filter(user => user.id !== userId));
    } catch (error) {
      console.error("ඉවත් කිරීමේදී දෝෂයක් ඇති විය:", error);
    }
  };

  const getRequestIngredientNames = (request) => {
    return getLowStockRequestIngredients(request, inventoryItemsById[request.inventoryId]);
  };
  const getRequestIngredientDetails = (request) => {
    if (request.requestType === 'ingredient') {
      const ingredientName = request.ingredientName || request.itemName;
      const requestedQuantity = Number(request.quantity);
      return ingredientName
        ? [{
          name: ingredientName,
          quantity: Number.isFinite(requestedQuantity) ? requestedQuantity : null,
          unit: request.unit || ''
        }]
        : [];
    }

    const recipeIngredients = getRecipeIngredientsForRequest(medicineRecipes, request);
    if (recipeIngredients.length > 0) return recipeIngredients;
    return getRequestIngredientNames(request).map((name) => ({ name, quantity: null, unit: '' }));
  };
  const getProductionEstimateOptions = (request) => {
    if (request.requestType === 'ingredient') {
      return getIngredientProductionEstimates(
        medicineRecipes,
        request.ingredientName || request.itemName,
        request.quantity,
        request.unit
      );
    }

    const packageUnit = request.packageUnit || null;
    const matchesPackage = (recipe) => (recipe.stockPackageUnit || null) === packageUnit;
    const recipe = medicineRecipes.find((item) =>
      item.medicineCode === request.itemCode && matchesPackage(item)
    ) || medicineRecipes.find((item) =>
      item.medicineName === request.itemName && matchesPackage(item)
    );
    return recipe ? [{
      recipeId: recipe.id,
      medicineCode: recipe.medicineCode || '',
      medicineName: recipe.medicineName || '',
      packageType: recipe.packageType || '',
      possibleQuantity: Number(request.quantity) || 0
    }] : [];
  };
  const getInitialEstimateAmounts = (request, recipe) => {
    const savedEstimate = productionEstimates[request.id] || request.productionEstimate;
    const savedAmounts = savedEstimate?.recipeId === recipe.id
      ? savedEstimate.ingredientAmounts || []
      : [];
    const requestedIngredientKey = request.requestType === 'ingredient'
      ? normalizeIngredientName(request.ingredientName || request.itemName)
      : '';

    return (recipe.ingredients || []).map((ingredient, index) => {
      const savedAmount = savedAmounts[index]?.name === ingredient.name
        ? savedAmounts[index]
        : savedAmounts.find((amount) =>
          normalizeIngredientName(amount.name) === normalizeIngredientName(ingredient.name)
        );
      const ingredientKey = normalizeIngredientName(ingredient.name);
      const stockItem = ingredientStockByName[ingredientKey];
      const isRequestedIngredient =
        request.requestType === 'ingredient' && ingredientKey === requestedIngredientKey;
      const defaultQuantity = isRequestedIngredient
        ? (Number(request.currentStock) || 0) + (Number(request.quantity) || 0)
        : stockItem?.quantity ?? '';

      return {
        name: ingredient.name,
        quantity: savedAmount?.quantity ?? defaultQuantity,
        unit: savedAmount?.unit || (isRequestedIngredient
          ? request.unit || ingredient.unit
          : stockItem?.unit || ingredient.unit)
      };
    });
  };
  const openProductionEstimateModal = (request) => {
    const estimateOptions = getProductionEstimateOptions(request);
    if (estimateOptions.length === 0) {
      alert('මෙම අමුද්‍රව්‍යය භාවිතා කරන වට්ටෝරුවක් සොයාගත නොහැක.');
      return;
    }

    const savedEstimate = productionEstimates[request.id] || request.productionEstimate;
    const recipeId = estimateOptions.some((estimate) => estimate.recipeId === savedEstimate?.recipeId)
      ? savedEstimate.recipeId
      : estimateOptions[0].recipeId;
    const recipe = medicineRecipes.find((item) => item.id === recipeId);
    if (!recipe) {
      alert('තෝරාගත් ඖෂධ වට්ටෝරුව සොයාගත නොහැක.');
      return;
    }

    setEstimateModalRequest(request);
    setEstimateRecipeId(recipeId);
    setEstimateIngredientAmounts(getInitialEstimateAmounts(request, recipe));
    setEstimateExpectedDate(
      savedEstimate?.expectedDate || request.expectedDate || getDefaultExpectedDate()
    );
  };
  const handleEstimateRecipeChange = (recipeId) => {
    const recipe = medicineRecipes.find((item) => item.id === recipeId);
    if (!recipe || !estimateModalRequest) return;

    setEstimateRecipeId(recipeId);
    setEstimateIngredientAmounts(getInitialEstimateAmounts(estimateModalRequest, recipe));
  };
  const handleEstimateIngredientAmountChange = (index, quantity) => {
    setEstimateIngredientAmounts((current) => current.map((ingredient, itemIndex) =>
      itemIndex === index ? { ...ingredient, quantity } : ingredient
    ));
  };
  const handleSaveProductionEstimate = async () => {
    if (!estimateModalRequest) return;
    if (!estimateExpectedDate) {
      alert('සැපයුම අවශ්‍ය දිනය තෝරන්න.');
      return;
    }

    const recipe = medicineRecipes.find((item) => item.id === estimateRecipeId);
    if (!recipe) {
      alert('ඖෂධ වට්ටෝරුවක් තෝරන්න.');
      return;
    }

    const missingQuantity = estimateIngredientAmounts.some((ingredient) =>
      String(ingredient.quantity).trim() === '' ||
      !Number.isFinite(Number(ingredient.quantity)) ||
      Number(ingredient.quantity) < 0
    );
    if (missingQuantity) {
      alert('සෑම අමුද්‍රව්‍යයකටම ඇති ප්‍රමාණය ඇතුළත් කරන්න. තොගය නොමැති නම් 0 ඇතුළත් කරන්න.');
      return;
    }

    const availableIngredients = estimateIngredientAmounts.map((ingredient) => ({
      ...ingredient,
      quantity: Number(ingredient.quantity)
    }));
    const calculation = calculateRecipeProductionEstimate(recipe, availableIngredients);
    if (!calculation) {
      alert('මෙම වට්ටෝරුවෙන් නිෂ්පාදන ඇස්තමේන්තුවක් ගණනය කළ නොහැක.');
      return;
    }

    const productionEstimate = {
      recipeId: recipe.id,
      medicineCode: recipe.medicineCode || '',
      medicineName: recipe.medicineName || '',
      packageType: recipe.packageType || '',
      possibleQuantity: calculation.possibleQuantity,
      limitingIngredient: calculation.limitingIngredient,
      expectedDate: estimateExpectedDate,
      ingredientAmounts: availableIngredients,
      ingredientYields: calculation.ingredientYields
    };

    setSavingEstimate(true);
    try {
      await updateDoc(doc(db, 'low_stock_requests', estimateModalRequest.id), {
        productionEstimate,
        updatedAt: serverTimestamp()
      });
      setProductionEstimates((current) => ({
        ...current,
        [estimateModalRequest.id]: productionEstimate
      }));
    } catch (error) {
      console.error('Error saving ingredient production estimate:', error);
      alert('නිෂ්පාදන ඇස්තමේන්තුව සුරැකීමේදී දෝෂයක් ඇති විය.');
    } finally {
      setSavingEstimate(false);
    }
  };
  const formatIngredientDetails = (ingredients) => ingredients.map((ingredient) =>
    ingredient.quantity == null
      ? ingredient.name
      : `${ingredient.name} ${ingredient.quantity}${ingredient.unit || ''}`
  ).join(', ');

  const toggleSentRequestDetails = (request) => {
    if (expandedSentRequestId === request.id) {
      setExpandedSentRequestId('');
      setFollowUpIngredientForm((current) =>
        current?.requestId === request.id ? null : current
      );
      return;
    }

    const requestIngredients = getRequestIngredientDetails(request);
    setExpandedSentRequestId(request.id);
    setFollowUpIngredientForm({
      requestId: request.id,
      ingredientName: requestIngredients[0]?.name || '',
      unit: requestIngredients[0]?.unit || '',
      supplierId: '',
      expectedDate: getDateInputValue(new Date())
    });
  };

  const updateFollowUpIngredientForm = (request, updates) => {
    const firstIngredient = getRequestIngredientDetails(request)[0];
    setFollowUpIngredientForm((current) => ({
      ...(current?.requestId === request.id
        ? current
        : {
          requestId: request.id,
          ingredientName: firstIngredient?.name || '',
          unit: firstIngredient?.unit || '',
          supplierId: '',
          expectedDate: getDateInputValue(new Date())
        }),
      ...updates
    }));
  };

  const handleVerifySupplierDelivery = async (event, request, supplierRequest) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const reportedIngredients = supplierRequest.deliveryReport?.ingredients || [];
    if (reportedIngredients.length === 0) {
      alert('Supplier භාරදුන් අමුද්‍රව්‍ය විස්තර ඇතුළත් කර නැත.');
      return;
    }

    const verifiedIngredients = reportedIngredients.map((ingredient, index) => ({
      name: ingredient.name,
      quantity: Number(String(formData.get(`receivedQuantity-${index}`) || '').trim().replace(',', '.')),
      unit: ingredient.unit || ''
    }));
    if (verifiedIngredients.some((ingredient) =>
      !Number.isFinite(ingredient.quantity) || ingredient.quantity < 0
    ) || !verifiedIngredients.some((ingredient) => ingredient.quantity > 0)) {
      alert('තහවුරු කරන ලද ප්‍රමාණ නිවැරදිව ඇතුළත් කරන්න. අවම වශයෙන් එක් ප්‍රමාණයක් 0 ට වැඩි විය යුතුය.');
      return;
    }

    const stockAdjustmentsByName = new Map();
    for (const ingredient of verifiedIngredients) {
      const nameKey = normalizeIngredientName(ingredient.name);
      const existingAdjustment = stockAdjustmentsByName.get(nameKey);
      if (existingAdjustment) {
        const quantityInAdjustmentUnit =
          !existingAdjustment.unit ||
          !ingredient.unit ||
          existingAdjustment.unit.toLocaleLowerCase() === ingredient.unit.toLocaleLowerCase()
            ? ingredient.quantity
            : convertIngredientQuantity(ingredient.quantity, ingredient.unit, existingAdjustment.unit);
        if (quantityInAdjustmentUnit === null) {
          alert(`"${ingredient.name}" සඳහා ඒකක වෙනස් බැවින් තහවුරු කළ නොහැක.`);
          return;
        }
        existingAdjustment.quantity += quantityInAdjustmentUnit;
        existingAdjustment.unit = existingAdjustment.unit || ingredient.unit;
      } else {
        const existing = ingredientStockByName[nameKey];
        stockAdjustmentsByName.set(nameKey, {
          name: ingredient.name,
          unit: ingredient.unit,
          quantity: ingredient.quantity,
          ref: existing?.id
            ? doc(db, 'ingredients', existing.id)
            : doc(collection(db, 'ingredients'))
        });
      }
    }
    const ingredientAdjustments = Array.from(stockAdjustmentsByName.values());
    const ingredientReferences = ingredientAdjustments.map((adjustment) => adjustment.ref);
    const relatedSupplierRequestIds = supplierResponses.filter((item) =>
      item.lowStockRequestId === request.id
    ).map((item) => item.id);

    setVerifyingDeliveryId(supplierRequest.id);
    try {
      await runTransaction(db, async (transaction) => {
        const supplierRequestRef = doc(db, 'supplier_requests', supplierRequest.id);
        const lowStockRequestRef = doc(db, 'low_stock_requests', request.id);
        const [supplierRequestSnapshot, lowStockRequestSnapshot] = await Promise.all([
          transaction.get(supplierRequestRef),
          transaction.get(lowStockRequestRef)
        ]);
        if (!supplierRequestSnapshot.exists() || !lowStockRequestSnapshot.exists()) {
          throw new Error('The delivery request no longer exists.');
        }
        if (supplierRequestSnapshot.data().deliveryVerification) {
          throw new Error('This delivery has already been verified.');
        }
        const currentDeliveryReport = supplierRequestSnapshot.data().deliveryReport;
        if (!currentDeliveryReport) {
          throw new Error('The supplier has not reported a delivery.');
        }
        const currentReportedIngredients = currentDeliveryReport.ingredients || [];
        if (
          currentReportedIngredients.length !== reportedIngredients.length ||
          currentReportedIngredients.some((ingredient, index) =>
            normalizeIngredientName(ingredient.name) !== normalizeIngredientName(reportedIngredients[index].name) ||
            Number(ingredient.quantity) !== Number(reportedIngredients[index].quantity) ||
            String(ingredient.unit || '').trim().toLocaleLowerCase() !==
              String(reportedIngredients[index].unit || '').trim().toLocaleLowerCase()
          )
        ) {
          throw new Error('The supplier delivery report changed. Refresh and verify the latest quantities.');
        }

        const ingredientSnapshots = await Promise.all(
          ingredientReferences.map((ingredientRef) => transaction.get(ingredientRef))
        );
        const parentData = lowStockRequestSnapshot.data();
        const supplierRequestIds = Array.from(new Set([
          ...(parentData.supplierRequestIds || []),
          ...relatedSupplierRequestIds,
          supplierRequest.id
        ]));
        const relatedRequestSnapshots = await Promise.all(supplierRequestIds.map((id) =>
          transaction.get(doc(db, 'supplier_requests', id))
        ));
        const verifiedDeliveryGroup = groupVerifiedIngredientDeliveries(
          relatedRequestSnapshots.map((snapshot, index) => ({
            id: supplierRequestIds[index],
            ...(snapshot.exists() ? snapshot.data() : {}),
            ...(supplierRequestIds[index] === supplierRequest.id
              ? { deliveryVerification: { ingredients: verifiedIngredients } }
              : {})
          }))
        ).find((group) => group.id === request.id);
        ingredientAdjustments.forEach((ingredient, index) => {
          const ingredientSnapshot = ingredientSnapshots[index];
          if (ingredientSnapshot.exists()) {
            const data = ingredientSnapshot.data();
            const existingUnit = String(data.unit || '').trim();
            const incomingUnit = String(ingredient.unit || '').trim();
            const quantityInExistingUnit =
              !existingUnit ||
              !incomingUnit ||
              existingUnit.toLocaleLowerCase() === incomingUnit.toLocaleLowerCase()
                ? ingredient.quantity
                : convertIngredientQuantity(ingredient.quantity, incomingUnit, existingUnit);
            if (quantityInExistingUnit === null) {
              throw new Error(`Unit mismatch for ${ingredient.name}.`);
            }
            transaction.update(ingredientReferences[index], {
              quantity: (Number(data.quantity) || 0) + quantityInExistingUnit,
              ...(!existingUnit && incomingUnit ? { unit: incomingUnit } : {}),
              updatedAt: serverTimestamp()
            });
          } else {
            transaction.set(ingredientReferences[index], {
              name: ingredient.name,
              quantity: ingredient.quantity,
              unit: ingredient.unit || 'ඒකක',
              minLevel: DEFAULT_INVENTORY_THRESHOLD,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp()
            });
          }
        });

        const currentProduction = parentData.pharmacyProduction || {};
        const isMedicineRequest = parentData.requestType !== 'ingredient';
        if (isMedicineRequest && currentProduction.status !== 'completed') {
          const recipeId = parentData.productionEstimate?.recipeId || currentProduction.recipeId;
          const recipe = medicineRecipes.find((item) => item.id === recipeId) ||
            DEFAULT_MEDICINE_RECIPES.find((item) => item.id === recipeId);
          const verifiedEstimate = recipe && verifiedDeliveryGroup
            ? calculateRecipeProductionEstimate(recipe, verifiedDeliveryGroup.ingredients)
            : null;
          const productionEstimate = verifiedEstimate && parentData.productionEstimate
            ? {
                ...parentData.productionEstimate,
                ingredientAmounts: verifiedDeliveryGroup.ingredients.map(({ name, quantity, unit }) => ({
                  name,
                  quantity,
                  unit
                })),
                possibleQuantity: verifiedEstimate.possibleQuantity,
                limitingIngredient: verifiedEstimate.limitingIngredient
              }
            : parentData.productionEstimate;
          const producedQuantity = Number(
            currentProduction.totalProducedQuantity ?? currentProduction.producedQuantity
          ) || 0;
          const expectedQuantity = verifiedEstimate
            ? Math.max(producedQuantity, verifiedEstimate.possibleQuantity)
            : Number(currentProduction.expectedQuantity) ||
              Number(parentData.productionEstimate?.possibleQuantity) ||
              Number(parentData.quantity) ||
              0;
          const verifiedDeliveryRequestIds = supplierRequestIds.filter((id, index) =>
            id === supplierRequest.id ||
            (relatedRequestSnapshots[index].exists() &&
              Boolean(relatedRequestSnapshots[index].data().deliveryVerification))
          );
          const deliveryRequestIds = Array.from(new Set([
            ...(currentProduction.deliveryRequestIds || []),
            ...verifiedDeliveryRequestIds
          ]));
          transaction.update(lowStockRequestRef, {
            status: 'awaiting_pharmacy_production',
            supplierRequestIds,
            ...(productionEstimate ? { productionEstimate } : {}),
            pharmacyProduction: {
              ...currentProduction,
              status: 'pending',
              itemName: parentData.itemName || parentData.productionEstimate?.medicineName || '',
              itemCode: parentData.itemCode || '',
              packageUnit: parentData.packageUnit || null,
              expectedQuantity,
              recipeId: recipeId || null,
              deliveryRequestIds,
              dueAt: currentProduction.dueAt || Timestamp.fromDate(new Date(Date.now() + 24 * 60 * 60 * 1000)),
              createdAt: currentProduction.createdAt || serverTimestamp(),
              updatedAt: serverTimestamp()
            },
            updatedAt: serverTimestamp()
          });
        } else if (!isMedicineRequest) {
          transaction.update(lowStockRequestRef, {
            status: 'delivery_verified',
            updatedAt: serverTimestamp()
          });
        }

        transaction.update(supplierRequestRef, {
          status: 'delivery_verified',
          deliveryVerification: {
            ingredients: verifiedIngredients,
            verifiedAt: serverTimestamp()
          },
          updatedAt: serverTimestamp()
        });
      });
    } catch (error) {
      console.error('Error verifying supplier delivery:', error);
      alert(`භාරදුන් අමුද්‍රව්‍ය තහවුරු කර Pharmacy වෙත යැවීමට නොහැකි විය. ${error.message || ''}`);
    } finally {
      setVerifyingDeliveryId('');
    }
  };

  const handleFollowUpIngredientSubmit = async (event, request, ingredient) => {
    event.preventDefault();
    if (!followUpIngredientForm || followUpIngredientForm.requestId !== request.id) return;

    const formElement = event.currentTarget;
    const formData = new FormData(formElement);
    const quantity = Number(String(formData.get('quantity') || '').trim().replace(',', '.'));
    if (!Number.isFinite(quantity) || quantity <= 0) {
      alert('යැවීමට අවශ්‍ය ප්‍රමාණය නිවැරදිව ඇතුළත් කරන්න.');
      return;
    }
    if (!followUpIngredientForm.expectedDate) {
      alert('අවශ්‍ය දිනය තෝරන්න.');
      return;
    }

    const supplier = suppliers.find((item) => item.id === followUpIngredientForm.supplierId);
    if (!supplier) {
      alert('වෙනත් සැපයුම්කරුවෙකු තෝරන්න.');
      return;
    }
    const supplierName = supplier.companyName || supplier.name || supplier.email;
    const relatedSupplierRequests = supplierResponses.filter((item) =>
      item.lowStockRequestId === request.id
    );
    const alreadyRequestedFromSupplier = relatedSupplierRequests.some((item) =>
      item.supplierId === supplier.id &&
      (
        !item.followUpRequest ||
        normalizeIngredientName(item.ingredientName) === normalizeIngredientName(ingredient.name)
      )
    );
    if (alreadyRequestedFromSupplier) {
      alert('මෙම අමුද්‍රව්‍යය සඳහා තෝරාගත් Supplier වෙත දැනටමත් ඉල්ලීමක් යවා ඇත.');
      return;
    }

    setSendingFollowUpRequest(true);
    try {
      const supplierRequestRef = doc(collection(db, 'supplier_requests'));
      const batch = writeBatch(db);
      batch.set(supplierRequestRef, {
        requestNumber: `SR-${Date.now().toString().slice(-8)}`,
        lowStockRequestId: request.id,
        requestType: 'ingredient',
        supplierId: supplier.id,
        supplierName,
        supplierEmail: supplier.email || '',
        ingredientName: ingredient.name,
        ingredientNames: [ingredient.name],
        ingredients: [{ name: ingredient.name, quantity, unit: ingredient.unit || '' }],
        quantity,
        unit: ingredient.unit || '',
        expectedDate: followUpIngredientForm.expectedDate,
        deliveryDate: null,
        status: 'approved',
        followUpRequest: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      batch.update(doc(db, 'low_stock_requests', request.id), {
        supplierRequestIds: arrayUnion(supplierRequestRef.id),
        updatedAt: serverTimestamp()
      });
      await batch.commit();
      formElement.reset();
      setFollowUpIngredientForm((current) => ({
        ...(current?.requestId === request.id
          ? current
          : {
            requestId: request.id,
            ingredientName: ingredient.name,
            unit: ingredient.unit || '',
            expectedDate: getDateInputValue(new Date())
          }),
        supplierId: ''
      }));
    } catch (error) {
      console.error('Error sending ingredient follow-up request:', error);
      alert('වෙනත් සැපයුම්කරුට ඉල්ලීම යැවීමේදී දෝෂයක් ඇති විය.');
    } finally {
      setSendingFollowUpRequest(false);
    }
  };

  const handleAcceptSupplyRequest = async (request) => {
    const supplierIds = supplierSelections[request.id] || [];
    if (supplierIds.length === 0) {
      alert('අවම වශයෙන් එක් සැපයුම්කරුවෙකු තෝරන්න.');
      return;
    }

    const ingredientDetails = getRequestIngredientDetails(request);
    if (ingredientDetails.length === 0) {
      alert('මෙම ඉල්ලීමට අවශ්‍ය අමුද්‍රව්‍ය සඳහන් කර නැත.');
      return;
    }
    const productionEstimateOptions = getProductionEstimateOptions(request);
    const productionEstimate = productionEstimates[request.id] || request.productionEstimate || null;
    if (
      productionEstimateOptions.length > 0 &&
      (!productionEstimate?.ingredientAmounts?.length ||
        !productionEstimateOptions.some((option) => option.recipeId === productionEstimate.recipeId))
    ) {
      alert('සැපයුම්කරුට යැවීමට පෙර නිෂ්පාදන ඇස්තමේන්තුව ගණනය කර සුරකින්න.');
      return;
    }
    const ingredientNames = ingredientDetails.map((ingredient) => ingredient.name);

    const selectedSuppliers = suppliers.filter((supplier) => supplierIds.includes(supplier.id));
    if (selectedSuppliers.length !== supplierIds.length) {
      alert('තෝරාගත් සැපයුම්කරුවෙකු සොයාගත නොහැක.');
      return;
    }

    setAcceptingRequestId(request.id);
    try {
      const requestNumber = `SR-${Date.now().toString().slice(-8)}`;
      const supplierNames = selectedSuppliers.map((supplier) =>
        supplier.companyName || supplier.name || supplier.email
      );
      const batch = writeBatch(db);
      const supplierRequestRefs = selectedSuppliers.map(() => doc(collection(db, 'supplier_requests')));
      const supplierIngredientDetails = request.requestType === 'ingredient'
        ? ingredientDetails.map(({ name }) => ({ name }))
        : ingredientDetails;
      const ingredientRequestQuantity = request.requestType === 'ingredient'
        ? { quantity: request.quantity, unit: request.unit }
        : {};

      selectedSuppliers.forEach((supplier, index) => {
        batch.set(supplierRequestRefs[index], {
          requestNumber,
          lowStockRequestId: request.id,
          requestType: request.requestType || 'medicine',
          supplierId: supplier.id,
          supplierName: supplierNames[index],
          ingredientName: formatIngredientDetails(ingredientDetails),
          ingredientNames,
          ingredients: supplierIngredientDetails,
          ...ingredientRequestQuantity,
          productionEstimate,
          status: 'approved',
          expectedDate: productionEstimate?.expectedDate || null,
          deliveryDate: null,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
      });

      batch.update(doc(db, 'low_stock_requests', request.id), {
        status: 'approved',
        productionEstimate,
        expectedDate: productionEstimate?.expectedDate || null,
        supplierIds,
        supplierNames,
        supplierId: selectedSuppliers.length === 1 ? selectedSuppliers[0].id : null,
        supplierName: supplierNames.join(', '),
        supplierRequestIds: arrayUnion(...supplierRequestRefs.map((supplierRequestRef) => supplierRequestRef.id)),
        requestNumber,
        acceptedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });

      await batch.commit();
      alert('ඉල්ලීම අනුමත කර සැපයුම්කරුට යවන ලදී.');
    } catch (error) {
      console.error('Error accepting low-stock supply request:', error);
      alert('ඉල්ලීම අනුමත කිරීමේදී දෝෂයක් ඇති විය.');
    } finally {
      setAcceptingRequestId('');
    }
  };

  const toggleSupplierSelection = (requestId, supplierId) => {
    setSupplierSelections((current) => {
      const selectedIds = current[requestId] || [];
      const nextSelectedIds = selectedIds.includes(supplierId)
        ? selectedIds.filter((selectedId) => selectedId !== supplierId)
        : [...selectedIds, supplierId];

      return { ...current, [requestId]: nextSelectedIds };
    });
  };

  const estimateModalRecipe = medicineRecipes.find((recipe) =>
    recipe.id === estimateRecipeId
  );
  const hasCompleteEstimateInputs = Boolean(
    estimateModalRecipe &&
    estimateIngredientAmounts.length === estimateModalRecipe.ingredients.length &&
    estimateIngredientAmounts.every((ingredient) =>
      String(ingredient.quantity).trim() !== '' &&
      Number.isFinite(Number(ingredient.quantity)) &&
      Number(ingredient.quantity) >= 0
    )
  );
  const liveEstimateCalculation = hasCompleteEstimateInputs
    ? calculateRecipeProductionEstimate(
      estimateModalRecipe,
      estimateIngredientAmounts.map((ingredient) => ({
        ...ingredient,
        quantity: Number(ingredient.quantity)
      }))
    )
    : null;
  const liveProductionEstimate = liveEstimateCalculation
    ? {
      medicineName: estimateModalRecipe.medicineName || '',
      packageType: estimateModalRecipe.packageType || '',
      possibleQuantity: liveEstimateCalculation.possibleQuantity,
      limitingIngredient: liveEstimateCalculation.limitingIngredient
    }
    : null;
  const sentSupplyWorkflowStatuses = new Set([
    'awaiting_supplier_deliveries',
    'awaiting_pharmacy_production',
    'production_completed',
    'delivery_verified'
  ]);
  const pendingSupplyRequests = supplyRequests.filter((request) =>
    request.status !== 'approved' && !sentSupplyWorkflowStatuses.has(request.status)
  );
  const sentSupplyRequests = supplyRequests.filter((request) =>
    request.status === 'approved' || sentSupplyWorkflowStatuses.has(request.status)
  );

  return (
    <div className="admin-page-scope">
      <div className="admin-container">
        <SidebarAdmin />

        {/* --- Main Content Area --- */}
        <main className="admin-main">
          <RoleTopbar
            roleLabel="පරිපාලක"
            notificationCount={pendingSupplyRequests.length}
          />

          <div className="content-inner">
            {/* --- Hero Banner Section --- */}
            <div className="hero-banner-container">
              <img src={heroBanner} alt="Ayurveda Banner" className="hero-banner-img" />
              <div className="hero-overlay-card">
                <h1 className="hero-title" style={{ fontSize: '2.3rem' }}>පරිපාලක පුවරුව</h1>
                <p className="hero-subtext">පද්ධතියේ සමස්ත පරිශීලක සහ දත්ත කළමනාකරණය</p>
                <p className="hero-tagline">ආයුර්වේද සුවය ඔබේ ළඟට</p>
              </div>
            </div>

            {/* Stats Cards Section */}
            <section className="stats-grid-admin">
              <div className="stat-card">
                <div className="stat-number">{loading ? '...' : stats.totalUsers}</div>
                <div className="stat-info">
                  <h4>සම්පූර්ණ පරිශීලකයින්</h4>
                  <p>පද්ධතියේ සමස්තය</p>
                </div>
              </div>

              <div className="stat-card">
                <div className="stat-number" style={{ color: '#0b4d3c' }}>{loading ? '...' : stats.doctors}</div>
                <div className="stat-info">
                  <h4>වෛද්‍යවරුන් සංඛ්‍යාව</h4>
                  <p>ක්‍රියාකාරී වෛද්‍යවරු</p>
                </div>
              </div>

              <div className="stat-card">
                <div className="stat-number" style={{ color: '#d97706' }}>{loading ? '...' : stats.staff}</div>
                <div className="stat-info">
                  <h4>කාර්ය මණ්ඩලය</h4>
                  <p>ෆාමසි සහ කවුන්ටර</p>
                </div>
              </div>

              <div className="stat-card">
                <div className="stat-number" style={{ color: '#2b6cb0' }}>{loading ? '...' : stats.patients}</div>
                <div className="stat-info">
                  <h4>ලියාපදිංචි රෝගීන්</h4>
                  <p>සමස්ත රෝගී දත්ත</p>
                </div>
              </div>
            </section>

            <section className="card-box" style={{ marginBottom: '24px' }}>
              <h3><span className="bar-icon">|</span> අඩු තොග සැපයුම් ඉල්ලීම්</h3>
              {pendingSupplyRequests.length > 0 && suppliers.length === 0 && (
                <p style={{ color: '#b45309', fontSize: '13px' }}>
                  Supplier ගිණුමක් නොමැත. ඉල්ලීම් අනුමත කිරීමට supplier පරිශීලකයකු Register කරන්න.
                </p>
              )}
              <div style={{ overflowX: 'auto' }}>
                <table className="admin-users-table-custom">
                  <thead>
                    <tr>
                      <th>අවශ්‍ය අමුද්‍රව්‍ය</th>
                      <th>වත්මන් තොගය</th>
                      <th>නිෂ්පාදන ඇස්තමේන්තුව</th>
                      <th>සැපයුම්කරු</th>
                      <th>ක්‍රියා</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pendingSupplyRequests.length === 0 ? (
                      <tr>
                        <td colSpan="5" style={{ textAlign: 'center', padding: '20px' }}>සැපයුම් ඉල්ලීම් නොමැත.</td>
                      </tr>
                    ) : pendingSupplyRequests.map((request) => {
                      const estimateOptions = getProductionEstimateOptions(request);
                      const selectedEstimate =
                        productionEstimates[request.id] || request.productionEstimate;

                      return (
                        <tr key={request.id}>
                          <td>{formatIngredientDetails(getRequestIngredientDetails(request)) || '—'}</td>
                          <td>{request.currentStock} ({request.unit})</td>
                          <td>
                            {estimateOptions.length === 0 ? (
                              <span>ගැළපෙන වට්ටෝරුවක් නැත</span>
                            ) : (
                              <>
                                {request.status !== 'approved' && (
                                  <button
                                    type="button"
                                    onClick={() => openProductionEstimateModal(request)}
                                    disabled={acceptingRequestId === request.id || savingEstimate}
                                    style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #d1ddd5', background: '#fff', color: '#155e3f', cursor: 'pointer' }}
                                  >
                                    නිෂ්පාදන ඇස්තමේන්තුව
                                  </button>
                                )}
                                {selectedEstimate?.ingredientAmounts?.length ? (
                                  <small style={{ display: 'block', marginTop: '6px', color: '#166534' }}>
                                    {selectedEstimate.medicineName}: {selectedEstimate.possibleQuantity} ක්
                                    {selectedEstimate.limitingIngredient
                                      ? ` (සීමාකාරී අමුද්‍රව්‍යය: ${selectedEstimate.limitingIngredient})`
                                      : ''}
                                    {selectedEstimate.expectedDate
                                      ? ` | අවශ්‍ය දිනය: ${selectedEstimate.expectedDate}`
                                      : ''}
                                  </small>
                                ) : request.status !== 'approved' ? (
                                  <small style={{ display: 'block', marginTop: '6px', color: '#64748b' }}>
                                    තවම ගණනය කර නැත
                                  </small>
                                ) : (
                                  <small style={{ display: 'block', marginTop: '6px', color: '#64748b' }}>—</small>
                                )}
                              </>
                            )}
                          </td>
                          <td>
                            {request.status === 'approved' ? (
                              <strong>{request.supplierNames?.join(', ') || request.supplierName || '—'}</strong>
                            ) : (
                              <details className="supplier-multiselect">
                                <summary>
                                  {supplierSelections[request.id]?.length
                                    ? `${supplierSelections[request.id].length} සැපයුම්කරුවන් තෝරා ඇත`
                                    : 'සැපයුම්කරුවන් තෝරන්න'}
                                </summary>
                                <div className="supplier-multiselect-options">
                                  {suppliers.map((supplier) => (
                                    <label key={supplier.id} className="supplier-multiselect-option">
                                      <input
                                        type="checkbox"
                                        checked={(supplierSelections[request.id] || []).includes(supplier.id)}
                                        onChange={() => toggleSupplierSelection(request.id, supplier.id)}
                                        disabled={acceptingRequestId === request.id}
                                      />
                                      <span>{supplier.companyName || supplier.name || supplier.email}</span>
                                    </label>
                                  ))}
                                </div>
                              </details>
                            )}
                          </td>
                          <td>
                            {request.status === 'approved' ? (
                              <span style={{ color: '#137333', fontWeight: '600' }}>Supplier වෙත යවා ඇත</span>
                            ) : (
                              <button
                                type="button"
                                className="btn-delete-custom"
                                onClick={() => handleAcceptSupplyRequest(request)}
                                disabled={acceptingRequestId === request.id}
                                style={{ background: '#1a5a38', color: '#fff' }}
                              >
                                {acceptingRequestId === request.id ? 'අනුමත කරමින්...' : 'අනුමත කරන්න'}
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="card-box" style={{ marginBottom: '24px' }}>
              <button
                type="button"
                aria-expanded={sentRequestsOpen}
                onClick={() => setSentRequestsOpen((open) => !open)}
                style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: 0, border: 0, background: 'transparent', cursor: 'pointer', textAlign: 'left' }}
              >
                <h3 style={{ margin: 0 }}><span className="bar-icon">|</span> සැපයුම්කරු වෙත යැවූ ඉල්ලීම් ({sentSupplyRequests.length})</h3>
                <span>{sentRequestsOpen ? 'සඟවන්න ▲' : 'විවෘත කරන්න ▼'}</span>
              </button>
              {sentRequestsOpen && (
                <div style={{ overflowX: 'auto', marginTop: '16px' }}>
                  <table className="admin-users-table-custom">
                    <thead>
                      <tr>
                        <th>අවශ්‍ය අමුද්‍රව්‍ය</th>
                        <th>වත්මන් තොගය</th>
                        <th>නිෂ්පාදන ඇස්තමේන්තුව</th>
                        <th>සැපයුම්කරු</th>
                        <th>තත්ත්වය / Supplier ප්‍රතිචාරය</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sentSupplyRequests.length === 0 ? (
                        <tr>
                          <td colSpan="5" style={{ textAlign: 'center', padding: '20px' }}>සැපයුම්කරු වෙත යැවූ ඉල්ලීම් නොමැත.</td>
                        </tr>
                      ) : sentSupplyRequests.map((request) => {
                        const estimate = request.productionEstimate;
                        const adminSentIngredients = estimate?.ingredientAmounts?.length
                          ? estimate.ingredientAmounts
                          : request.requestType === 'ingredient'
                            ? getRequestIngredientDetails(request)
                            : [];
                        const requestSupplierResponses = supplierResponses.filter((supplierRequest) =>
                          supplierRequest.lowStockRequestId === request.id &&
                          supplierRequest.supplierResponse
                        ).sort((left, right) => {
                          const leftDate = left.supplierResponse.proposedDeliveryDate || '9999-12-31';
                          const rightDate = right.supplierResponse.proposedDeliveryDate || '9999-12-31';
                          return leftDate.localeCompare(rightDate);
                        });
                        const relatedSupplierRequests = supplierResponses.filter((supplierRequest) =>
                          supplierRequest.lowStockRequestId === request.id
                        );
                        const followUpSupplierRequests = relatedSupplierRequests.filter((supplierRequest) =>
                          supplierRequest.followUpRequest
                        );
                        const requestIngredients = getRequestIngredientDetails(request);
                        const selectedFollowUpIngredient = requestIngredients.find((ingredient) =>
                          normalizeIngredientName(ingredient.name) ===
                          normalizeIngredientName(followUpIngredientForm?.requestId === request.id
                            ? followUpIngredientForm.ingredientName
                            : requestIngredients[0]?.name)
                        ) || requestIngredients[0];
                        const availableFollowUpSuppliers = suppliers.filter((supplier) =>
                          !relatedSupplierRequests.some((supplierRequest) =>
                            !supplierRequest.followUpRequest && supplierRequest.supplierId === supplier.id
                          ) &&
                          !followUpSupplierRequests.some((supplierRequest) =>
                            supplierRequest.supplierId === supplier.id &&
                            normalizeIngredientName(supplierRequest.ingredientName) ===
                            normalizeIngredientName(selectedFollowUpIngredient?.name)
                          )
                        );
                        const selectedFollowUpSupplier = availableFollowUpSuppliers.find((supplier) =>
                          supplier.id === followUpIngredientForm?.supplierId
                        );
                        const selectedFollowUpSupplierName = selectedFollowUpSupplier
                          ? selectedFollowUpSupplier.companyName || selectedFollowUpSupplier.name || selectedFollowUpSupplier.email
                          : '';
                        const workflowStatusLabel = request.status === 'awaiting_supplier_deliveries'
                          ? 'Supplier භාරදීම සහ Admin තහවුරු කිරීම බලාපොරොත්තුවෙන්'
                          : request.status === 'awaiting_pharmacy_production'
                            ? 'Pharmacy නිෂ්පාදනය සඳහා යොමු කර ඇත'
                            : request.status === 'production_completed'
                              ? `Pharmacy නිෂ්පාදනය සම්පූර්ණයි · ${request.pharmacyProduction?.producedQuantity || 0} · කල් ඉකුත් වීම: ${request.pharmacyProduction?.expiryDate || '—'}`
                              : request.status === 'delivery_verified'
                                ? 'භාරදුන් අමුද්‍රව්‍ය Admin විසින් තහවුරු කර ඇත'
                                : 'Supplier වෙත යවා ඇත';

                        return (
                          <React.Fragment key={request.id}>
                            <tr className={requestSupplierResponses.length > 0 ? 'supplier-response-received' : ''}>
                              <td>{formatIngredientDetails(getRequestIngredientDetails(request)) || '—'}</td>
                              <td>{request.currentStock ?? '—'} {request.unit || ''}</td>
                              <td>
                                {estimate?.medicineName
                                  ? `${estimate.medicineName}: ${estimate.possibleQuantity ?? '—'} ක්${estimate.expectedDate ? ` | අවශ්‍ය දිනය: ${estimate.expectedDate}` : ''}`
                                  : '—'}
                              </td>
                              <td><strong>{request.supplierNames?.join(', ') || request.supplierName || '—'}</strong></td>
                              <td>
                                <span style={{ display: 'block', color: request.status === 'production_completed' ? '#166534' : '#137333', fontWeight: '600' }}>
                                  {workflowStatusLabel}
                                </span>
                                <button
                                  type="button"
                                  aria-expanded={expandedSentRequestId === request.id}
                                  aria-controls={`sent-request-details-${request.id}`}
                                  onClick={() => toggleSentRequestDetails(request)}
                                  style={{ marginTop: '6px', padding: '5px 8px', border: '1px solid #d1ddd5', borderRadius: '6px', background: '#fff', color: '#155e3f', cursor: 'pointer' }}
                                >
                                  {expandedSentRequestId === request.id
                                    ? 'විස්තර සඟවන්න'
                                    : 'Admin සහ Supplier විස්තර බලන්න'}
                                </button>
                                <small style={{ display: 'block', marginTop: '6px', color: '#64748b' }}>
                                  {requestSupplierResponses.length > 0
                                    ? 'Supplier ප්‍රතිචාරය ලැබී ඇත'
                                    : 'Supplier ප්‍රතිචාරය බලාපොරොත්තුවෙන්...'}
                                </small>
                              </td>
                            </tr>
                            {expandedSentRequestId === request.id && (
                              <tr>
                                <td id={`sent-request-details-${request.id}`} colSpan="5" style={{ padding: '14px 18px', background: '#f8faf8' }}>
                                  <div style={{ padding: '10px', borderRadius: '8px', background: '#eff6ff', color: '#1e40af' }}>
                                    <strong>Admin යැවූ අමුද්‍රව්‍ය ප්‍රමාණ</strong>
                                    {adminSentIngredients.length > 0 ? (
                                      <ul style={{ margin: '8px 0 0', paddingLeft: '20px' }}>
                                        {adminSentIngredients.map((ingredient, index) => (
                                          <li key={`${ingredient.name}-${index}`}>
                                            {ingredient.name}: {ingredient.quantity ?? '—'} {ingredient.unit || ''}
                                          </li>
                                        ))}
                                      </ul>
                                    ) : (
                                      <p style={{ margin: '8px 0 0' }}>ප්‍රමාණ ඇතුළත් කර නැත.</p>
                                    )}
                                  </div>
                                  <div style={{ marginTop: '12px' }}>
                                    <strong>Supplier ප්‍රතිචාරය</strong>
                                    {requestSupplierResponses.length > 0 ? (
                                      requestSupplierResponses.map((supplierRequest) => (
                                        <div key={supplierRequest.id} style={{ marginTop: '8px', padding: '10px', borderRadius: '8px', background: '#f0fdf4', color: '#166534' }}>
                                          <strong>{supplierRequest.supplierName || 'Supplier'}</strong>
                                          <small style={{ display: 'block', marginTop: '4px' }}>
                                            සැපයිය හැකි දිනය: {supplierRequest.supplierResponse.proposedDeliveryDate || '—'}
                                          </small>
                                          <ul style={{ margin: '5px 0 0', paddingLeft: '18px' }}>
                                            {(supplierRequest.supplierResponse.ingredients || []).map((ingredient, index) => (
                                              <li key={`${ingredient.name}-${index}`}>
                                                {ingredient.name}: {ingredient.quantity} {ingredient.unit || ''}
                                              </li>
                                            ))}
                                          </ul>
                                          {supplierRequest.supplierResponse.note && (
                                            <small style={{ display: 'block', marginTop: '5px' }}>
                                              සටහන: {supplierRequest.supplierResponse.note}
                                            </small>
                                          )}
                                          {supplierRequest.deliveryReport && (
                                            <div style={{ marginTop: '10px', padding: '9px', borderRadius: '6px', background: '#fff', color: '#334155' }}>
                                              <strong>Supplier භාරදුන් බව දැනුම්දී ඇත · {supplierRequest.deliveryReport.deliveredDate}</strong>
                                              {supplierRequest.deliveryReport.ingredients?.map((ingredient, index) => (
                                                <div key={`${ingredient.name}-${index}`} style={{ marginTop: '4px' }}>
                                                  {ingredient.name}: {ingredient.quantity} {ingredient.unit || ''}
                                                </div>
                                              ))}
                                              {supplierRequest.deliveryReport.note && (
                                                <small style={{ display: 'block', marginTop: '4px' }}>
                                                  සටහන: {supplierRequest.deliveryReport.note}
                                                </small>
                                              )}
                                              {supplierRequest.deliveryVerification ? (
                                                <div style={{ marginTop: '8px', color: '#166534' }}>
                                                  <strong>Admin තහවුරු කළ ප්‍රමාණ</strong>
                                                  {supplierRequest.deliveryVerification.ingredients?.map((ingredient, index) => (
                                                    <div key={`${ingredient.name}-${index}`}>
                                                      {ingredient.name}: {ingredient.quantity} {ingredient.unit || ''}
                                                    </div>
                                                  ))}
                                                </div>
                                              ) : (
                                                <form
                                                  key={`${supplierRequest.id}-${supplierRequest.deliveryReport.reportedAt?.toMillis?.() || supplierRequest.deliveryReport.deliveredDate}`}
                                                  onSubmit={(event) => handleVerifySupplierDelivery(event, request, supplierRequest)}
                                                  style={{ display: 'grid', gap: '8px', marginTop: '10px' }}
                                                >
                                                  <strong>ලැබුණු ප්‍රමාණ පරීක්ෂා කර Pharmacy වෙත යවන්න</strong>
                                                  {supplierRequest.deliveryReport.ingredients?.map((ingredient, index) => (
                                                    <label key={`${ingredient.name}-${index}`} style={{ display: 'grid', gridTemplateColumns: 'minmax(130px, 1fr) minmax(140px, 200px)', gap: '8px', alignItems: 'center', fontSize: '12px' }}>
                                                      <span>{ingredient.name} ({ingredient.unit || 'ඒකක'})</span>
                                                      <input
                                                        type="text"
                                                        inputMode="decimal"
                                                        pattern="[0-9]+([.,][0-9]+)?"
                                                        name={`receivedQuantity-${index}`}
                                                        defaultValue={String(ingredient.quantity)}
                                                        required
                                                        disabled={verifyingDeliveryId === supplierRequest.id}
                                                        style={{ width: '100%', padding: '7px', border: '1px solid #d5ded7', borderRadius: '6px' }}
                                                      />
                                                    </label>
                                                  ))}
                                                  <button
                                                    type="submit"
                                                    disabled={verifyingDeliveryId === supplierRequest.id}
                                                    style={{ justifySelf: 'start', padding: '8px 11px', border: 0, borderRadius: '6px', background: '#1a5a38', color: '#fff', cursor: 'pointer' }}
                                                  >
                                                    {verifyingDeliveryId === supplierRequest.id
                                                      ? 'පරීක්ෂා කරමින්...'
                                                      : 'ප්‍රමාණ තහවුරු කර Pharmacy වෙත යවන්න'}
                                                  </button>
                                                </form>
                                              )}
                                            </div>
                                          )}
                                        </div>
                                      ))
                                    ) : (
                                      <p style={{ margin: '8px 0 0', color: '#64748b' }}>තවම Supplier ප්‍රතිචාරයක් ලැබී නැත.</p>
                                    )}
                                  </div>
                                  <section style={{ marginTop: '12px', padding: '14px', border: '1px solid #ead8b5', borderRadius: '10px', background: '#fffaf0' }}>
                                    <strong style={{ display: 'block', color: '#7c4a03' }}>
                                      අමුද්‍රව්‍යයක් වෙනත් Supplier කෙනෙකුට වෙනම යවන්න
                                    </strong>
                                    <p style={{ margin: '5px 0 12px', fontSize: '13px', color: '#765b32' }}>
                                      අමුද්‍රව්‍යය තෝරා, අවශ්‍ය ප්‍රමාණය ඇතුළත් කර, Supplier කෙනෙකු තෝරා යවන්න.
                                    </p>
                                    {selectedFollowUpIngredient ? (
                                      <form
                                        onSubmit={(event) => handleFollowUpIngredientSubmit(event, request, selectedFollowUpIngredient)}
                                        style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px', alignItems: 'end' }}
                                      >
                                        <label style={{ fontSize: '12px', fontWeight: '600' }}>
                                          අමුද්‍රව්‍යය
                                          <select
                                            required
                                            value={followUpIngredientForm?.requestId === request.id
                                              ? followUpIngredientForm.ingredientName
                                              : selectedFollowUpIngredient.name}
                                            onChange={(event) => {
                                              const ingredientName = event.currentTarget.value;
                                              const ingredient = requestIngredients.find((item) => item.name === ingredientName);
                                              updateFollowUpIngredientForm(request, {
                                                ingredientName: ingredient?.name || '',
                                                unit: ingredient?.unit || '',
                                                supplierId: ''
                                              });
                                            }}
                                            disabled={sendingFollowUpRequest}
                                            style={{ display: 'block', width: '100%', marginTop: '4px', padding: '9px', border: '1px solid #d5ded7', borderRadius: '6px', background: '#fff' }}
                                          >
                                            {requestIngredients.map((ingredient, index) => (
                                              <option key={`${ingredient.name}-${index}`} value={ingredient.name}>
                                                {ingredient.name}
                                              </option>
                                            ))}
                                          </select>
                                        </label>
                                        <label style={{ fontSize: '12px', fontWeight: '600' }}>
                                          යැවිය යුතු ප්‍රමාණය ({selectedFollowUpIngredient.unit || 'ඒකක'})
                                          <input
                                            key={`${request.id}-${selectedFollowUpIngredient.name}`}
                                            type="text"
                                            inputMode="decimal"
                                            pattern="[0-9]+([.,][0-9]+)?"
                                            required
                                            name="quantity"
                                            defaultValue=""
                                            disabled={sendingFollowUpRequest}
                                            style={{ display: 'block', width: '100%', marginTop: '4px', padding: '9px', border: '1px solid #d5ded7', borderRadius: '6px' }}
                                          />
                                        </label>
                                        <label style={{ fontSize: '12px', fontWeight: '600' }}>
                                          වෙනත් Supplier
                                          <select
                                            required
                                            value={followUpIngredientForm?.requestId === request.id ? followUpIngredientForm.supplierId : ''}
                                            onChange={(event) => {
                                              const supplierId = event.currentTarget.value;
                                              updateFollowUpIngredientForm(request, { supplierId });
                                            }}
                                            disabled={sendingFollowUpRequest || availableFollowUpSuppliers.length === 0}
                                            style={{ display: 'block', width: '100%', marginTop: '4px', padding: '9px', border: '1px solid #d5ded7', borderRadius: '6px', background: '#fff' }}
                                          >
                                            <option value="">Supplier තෝරන්න</option>
                                            {availableFollowUpSuppliers.map((supplier) => (
                                              <option key={supplier.id} value={supplier.id}>
                                                {supplier.companyName || supplier.name || supplier.email}
                                                {supplier.email && supplier.email !== (supplier.companyName || supplier.name)
                                                  ? ` (${supplier.email})`
                                                  : ''}
                                              </option>
                                            ))}
                                          </select>
                                        </label>
                                        {selectedFollowUpSupplier && (
                                          <div style={{ gridColumn: '1 / -1', padding: '9px 11px', borderRadius: '6px', background: '#ecfdf3', color: '#166534', fontSize: '13px' }}>
                                            මෙම ඉල්ලීම යවනු ලබන්නේ: <strong>{selectedFollowUpSupplierName}</strong>
                                            {selectedFollowUpSupplier.email && selectedFollowUpSupplier.email !== selectedFollowUpSupplierName
                                              ? ` (${selectedFollowUpSupplier.email})`
                                              : ''}
                                          </div>
                                        )}
                                        <label style={{ fontSize: '12px', fontWeight: '600' }}>
                                          අවශ්‍ය දිනය
                                          <input
                                            type="date"
                                            min={getDateInputValue(new Date())}
                                            required
                                            value={followUpIngredientForm?.requestId === request.id
                                              ? followUpIngredientForm.expectedDate
                                              : getDateInputValue(new Date())}
                                            onChange={(event) => {
                                              const expectedDate = event.currentTarget.value;
                                              updateFollowUpIngredientForm(request, { expectedDate });
                                            }}
                                            disabled={sendingFollowUpRequest}
                                            style={{ display: 'block', width: '100%', marginTop: '4px', padding: '9px', border: '1px solid #d5ded7', borderRadius: '6px' }}
                                          />
                                        </label>
                                        <button
                                          type="submit"
                                          disabled={sendingFollowUpRequest || availableFollowUpSuppliers.length === 0}
                                          style={{ padding: '10px 14px', border: 0, borderRadius: '6px', background: '#1a5a38', color: '#fff', cursor: 'pointer' }}
                                        >
                                          {sendingFollowUpRequest ? 'යවමින්...' : 'Supplier වෙත යවන්න'}
                                        </button>
                                        {availableFollowUpSuppliers.length === 0 && (
                                          <small style={{ color: '#9a3412' }}>
                                            මුල් ඉල්ලීම යැවූ අයට අමතර වෙනත් Supplier ගිණුමක් නොමැත.
                                          </small>
                                        )}
                                      </form>
                                    ) : (
                                      <p style={{ margin: 0 }}>මෙම ඉල්ලීමට අමුද්‍රව්‍ය තෝරාගත නොහැක.</p>
                                    )}
                                    {followUpSupplierRequests.length > 0 && (
                                      <div style={{ marginTop: '14px', paddingTop: '10px', borderTop: '1px solid #ead8b5' }}>
                                        <strong style={{ fontSize: '13px' }}>වෙනත් Supplier වෙත යැවූ ඉල්ලීම්</strong>
                                        {followUpSupplierRequests.map((supplierRequest) => {
                                          const suppliedIngredient = supplierRequest.supplierResponse?.ingredients?.find((item) =>
                                            normalizeIngredientName(item.name) === normalizeIngredientName(supplierRequest.ingredientName)
                                          );
                                          return (
                                            <small key={supplierRequest.id} style={{ display: 'block', marginTop: '5px' }}>
                                              {supplierRequest.ingredientName}: {supplierRequest.quantity} {supplierRequest.unit || ''}
                                              {' · '}{supplierRequest.supplierName || 'Supplier'}
                                              {' · '}{suppliedIngredient
                                                ? `සැපයිය හැකි ${suppliedIngredient.quantity} ${suppliedIngredient.unit || supplierRequest.unit || ''} (${supplierRequest.supplierResponse.proposedDeliveryDate || 'දිනයක් සඳහන් නැත'})`
                                                : 'ප්‍රතිචාරය බලාපොරොත්තුවෙන්'}
                                            </small>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </section>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {estimateModalRequest && estimateModalRecipe && (
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="production-estimate-title"
                style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1100, padding: '16px' }}
              >
                <section className="card-box" style={{ width: '620px', maxWidth: '100%', maxHeight: '90vh', overflowY: 'auto', padding: '24px' }}>
                  <h2 id="production-estimate-title" style={{ margin: '0 0 8px', color: '#155e3f' }}>
                    නිෂ්පාදන ඇස්තමේන්තුව
                  </h2>
                  <p style={{ margin: '0 0 16px', color: '#64748b', fontSize: '13px' }}>
                    {estimateModalRequest.requestType === 'ingredient'
                      ? `ඉල්ලූ අමුද්‍රව්‍යය: ${estimateModalRequest.ingredientName || estimateModalRequest.itemName} ${estimateModalRequest.quantity} ${estimateModalRequest.unit} | දැනට තොගය: ${estimateModalRequest.currentStock} ${estimateModalRequest.unit}`
                      : `අඩු තොග ඖෂධය: ${estimateModalRequest.itemName} | ඉල්ලූ නිෂ්පාදන ප්‍රමාණය: ${estimateModalRequest.quantity} ${estimateModalRequest.unit}`}
                  </p>
                  <small style={{ display: 'block', marginBottom: '14px', color: '#64748b' }}>
                    ඉල්ලූ අමුද්‍රව්‍යයට දැනට ඇති තොගය සහ ඉල්ලූ ප්‍රමාණය එකතු කර ඇත. අනෙක් අමුද්‍රව්‍යවල තොග ප්‍රමාණද පුරවා ඇත; අවශ්‍ය නම් වෙනස් කරන්න.
                  </small>

                  <label style={{ display: 'block', marginBottom: '16px', fontWeight: '600', color: '#374151' }}>
                    ඖෂධ වට්ටෝරුව
                    <select
                      value={estimateRecipeId}
                      onChange={(event) => handleEstimateRecipeChange(event.target.value)}
                      style={{ display: 'block', width: '100%', marginTop: '6px', padding: '10px', borderRadius: '8px', border: '1px solid #d1d5db', background: '#fff' }}
                    >
                      {getProductionEstimateOptions(estimateModalRequest).map((estimate) => (
                        <option key={estimate.recipeId} value={estimate.recipeId}>
                          {estimate.medicineCode} - {estimate.medicineName} - {estimate.packageType}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label style={{ display: 'block', marginBottom: '16px', fontWeight: '600', color: '#374151' }}>
                    අමුද්‍රව්‍ය සැපයිය යුතු දිනය
                    <input
                      type="date"
                      value={estimateExpectedDate}
                      min={getDateInputValue(new Date())}
                      max={getDefaultExpectedDate()}
                      onChange={(event) => setEstimateExpectedDate(event.target.value)}
                      required
                      style={{ display: 'block', width: '100%', marginTop: '6px', padding: '10px', borderRadius: '8px', border: '1px solid #d1d5db' }}
                    />
                  </label>

                  <p style={{ margin: '0 0 8px', color: '#64748b', fontSize: '13px' }}>
                    එක් නිෂ්පාදන ඒකකයකට අවශ්‍ය ප්‍රමාණය බලන්න. ඇති ප්‍රමාණ ඇතුළත් කරන විට නිෂ්පාදන ගණන ස්වයංක්‍රීයව යාවත්කාලීන වේ.
                  </p>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
                    {estimateModalRecipe.ingredients.map((ingredient, index) => (
                      <div key={`${ingredient.name}-${index}`} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', alignItems: 'center', padding: '7px 9px', border: '1px solid #e5e7eb', borderRadius: '8px' }}>
                        <div>
                          <strong>{ingredient.name}</strong>
                          <small style={{ display: 'block', marginTop: '2px', color: '#64748b' }}>
                            {estimateModalRecipe.packageType
                              ? `${estimateModalRecipe.packageType.replace(/^භාග බෝතල්$/, 'එක් භාග බෝතලයක්')} සඳහා අවශ්‍ය වන ප්‍රමාණය: `
                              : 'එක් ඒකකයක් සඳහා අවශ්‍ය වන ප්‍රමාණය: '}
                            {ingredient.quantity} {ingredient.unit}
                          </small>
                        </div>
                        <label style={{ fontSize: '12px', fontWeight: '600', color: '#374151' }}>
                          ඇති ප්‍රමාණය ({estimateIngredientAmounts[index]?.unit || ingredient.unit})
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={estimateIngredientAmounts[index]?.quantity ?? ''}
                            onChange={(event) => handleEstimateIngredientAmountChange(index, event.target.value)}
                            style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: '3px', padding: '6px 8px', borderRadius: '6px', border: '1px solid #d1d5db' }}
                          />
                        </label>
                      </div>
                    ))}
                  </div>

                  {liveProductionEstimate ? (
                    <div role="status" style={{ marginTop: '16px', padding: '12px', borderRadius: '8px', background: '#ecfdf5', color: '#166534' }}>
                      <strong>
                        {liveProductionEstimate.medicineName} නිෂ්පාදනය කළ හැකි ආසන්න ප්‍රමාණය: {liveProductionEstimate.possibleQuantity} {liveProductionEstimate.packageType}
                      </strong>
                      <small style={{ display: 'block', marginTop: '4px' }}>
                        සීමාකාරී අමුද්‍රව්‍යය: {liveProductionEstimate.limitingIngredient}
                      </small>
                    </div>
                  ) : (
                    <small style={{ display: 'block', marginTop: '16px', color: '#64748b' }}>
                      ඇස්තමේන්තුව බැලීමට සියලු අමුද්‍රව්‍ය ප්‍රමාණ ඇතුළත් කරන්න.
                    </small>
                  )}

                  <div style={{ display: 'flex', gap: '10px', marginTop: '18px' }}>
                    <button
                      type="button"
                      onClick={() => setEstimateModalRequest(null)}
                      disabled={savingEstimate}
                      style={{ flex: 1, padding: '10px', border: 0, borderRadius: '8px', background: '#f3ede2', color: '#5c4a42', fontWeight: '600', cursor: 'pointer' }}
                    >
                      වසන්න
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveProductionEstimate}
                      disabled={savingEstimate || !liveProductionEstimate}
                      style={{ flex: 1, padding: '10px', border: 0, borderRadius: '8px', background: '#1a5a38', color: '#fff', fontWeight: '600', cursor: 'pointer' }}
                    >
                      {savingEstimate ? 'සුරකිමින්...' : 'ඇස්තමේන්තුව සුරකින්න'}
                    </button>
                  </div>
                </section>
              </div>
            )}

            {/* Users Table Card Section */}
            <section className="card-box" style={{ marginBottom: '24px' }}>
              <h3><span className="bar-icon">|</span> පද්ධතියේ ලියාපදිංචි පරිශීලකයින්</h3>
              
              <div className="table-responsive-wrapper" style={{ overflowX: 'auto' }}>
                <table className="admin-users-table-custom">
                  <thead>
                    <tr>
                      <th>නම</th>
                      <th>විද්‍යුත් තැපෑල</th>
                      <th>දුරකථන අංකය</th>
                      <th>භූමිකාව (Role)</th>
                      <th>ක්‍රියාමාර්ග</th>
                    </tr>
                  </thead>
                  <tbody>
                    {loading ? (
                      <tr><td colSpan="5" style={{ textAlign: 'center', padding: '20px' }}>දත්ත පූරණය වෙමින් පවතී...</td></tr>
                    ) : users.length === 0 ? (
                      <tr><td colSpan="5" style={{ textAlign: 'center', padding: '20px' }}>පරිශීලකයින් හමු නොවීය.</td></tr>
                    ) : (
                      users.map((user) => (
                        <tr key={user.id}>
                          <td>{user.name || 'N/A'}</td>
                          <td>{user.email}</td>
                          <td>{user.phone || 'N/A'}</td>
                          <td>
                            <span className={`role-badge-custom ${user.role || 'staff'}`}>
                              {user.role || 'user'}
                            </span>
                          </td>
                          <td>
                            <button 
                              className="btn-delete-custom" 
                              onClick={() => handleDeleteUser(user.id)}
                            >
                              ඉවත් කරන්න
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        </main>
      </div>
    </div>
  );
}