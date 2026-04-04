// This file holds the main code for plugins. Code in this file has access to
// the *figma document* via the figma global object.
// You can access browser APIs in the <script> tag inside "ui.html" which has a
// full browser environment (See https://www.figma.com/plugin-docs/how-plugins-run).

figma.showUI(__html__, { width: 700, height: 400, themeColors: true });

// Constants for bindable text field properties that can have variables attached
const BINDABLE_TEXT_FIELD_PROPERTIES: VariableBindableTextField[] = [
  'fontFamily',
  'fontSize',
  'fontWeight',
  'lineHeight',
  'letterSpacing',
  'paragraphSpacing',
  'paragraphIndent'
];

// Type definitions for better readability
interface TextStyleInfo {
  id: string;
  name: string;
  fontName: FontName;
}

interface VariableInfo {
  id: string;
  name: string;
  resolvedType: string;
  collectionName: string;
}

interface SelectionStyleInfo {
  id: string;
  name: string;
  textStyleId: string;
  missing: boolean;
}

interface SelectionVariableInfo {
  id: string;
  name: string;
  collectionName: string;
  resolvedType: string;
  properties: string[];
}

/**
 * Fetches all locally available text styles from the Figma document.
 * @returns Array of text style information objects
 */
async function fetchLocalTextStyles(): Promise<TextStyleInfo[]> {
  try {
    const textStyles = await figma.getLocalTextStylesAsync();
    return textStyles.map(style => ({
      id: style.id,
      name: style.name,
      fontName: style.fontName
    }));
  } catch (error) {
    console.error('Error fetching local text styles:', error);
    return [];
  }
}

async function extractVariableWithCollection(variable: Variable): Promise<VariableInfo> {
  let collectionName = "";
  try {
    const collection = await figma.variables.getVariableCollectionByIdAsync(
      variable.variableCollectionId
    );
    if (collection) {
      collectionName = collection.name;
    }
  } catch (collectionError) {
    console.warn("Could not fetch collection for variable", variable.id);
  }

  return {
    id: variable.id,
    name: variable.name,
    resolvedType: variable.resolvedType,
    collectionName
  };
}

/**
 * Fetches all local variables of type FLOAT or STRING from the Figma document.
 * These are the variable types that can be bound to text properties.
 * @returns Array of variable information objects with their collection names
 */
async function fetchLocalVariables(): Promise<VariableInfo[]> {
  try {
    const allVariables = await figma.variables.getLocalVariablesAsync();
    const textBindableVariables = allVariables.filter(
      variable => variable.resolvedType === 'FLOAT' || variable.resolvedType === 'STRING'
    );

    const variablesWithCollections: VariableInfo[] = [];

    for (const variable of textBindableVariables) {
      const variableWithCollection = await extractVariableWithCollection(variable)
      variablesWithCollections.push(variableWithCollection);
    }

    return variablesWithCollections;
  } catch (error) {
    console.error('Error fetching local variables:', error);
    return [];
  }
}

/**
 * Retrieves collection name for a given variable.
 * @param variableCollectionId - The ID of the variable collection
 * @returns The collection name or empty string if not found
 */
async function getVariableCollectionName(variableCollectionId: string): Promise<string> {
  try {
    const collection = await figma.variables.getVariableCollectionByIdAsync(variableCollectionId);
    return collection ? collection.name : "";
  } catch (error) {
    return "";
  }
}

/**
 * Traverses the selection and extracts unique text styles used by text nodes.
 * Handles both valid local styles and missing/remote styles.
 * @param selection - The currently selected nodes in Figma
 * @returns Array of style information found in the selection
 */
async function extractTextStylesFromSelection(
  selection: readonly SceneNode[]
): Promise<SelectionStyleInfo[]> {
  const foundStyles: SelectionStyleInfo[] = [];
  const processedStyleIds = new Set<string>();

  async function processNode(node: SceneNode): Promise<void> {
    if (node.type === 'TEXT') {
      const textStyleId = node.textStyleId;

      // Skip nodes with mixed styles (multiple styles in single text node)
      if (textStyleId === figma.mixed) return;

      const hasValidStyleId = textStyleId && typeof textStyleId === 'string';
      const isNotAlreadyProcessed = hasValidStyleId && !processedStyleIds.has(textStyleId);

      if (isNotAlreadyProcessed) {
        processedStyleIds.add(textStyleId);

        try {
          const style = await figma.getStyleByIdAsync(textStyleId);
          const isValidTextStyle = style && style.type === 'TEXT';

          if (isValidTextStyle) {
            foundStyles.push({
              id: style.id,
              name: style.name,
              textStyleId: style.id,
              missing: false
            });
          } else {
            // Style exists but is not local - mark as missing/remote
            foundStyles.push({
              id: textStyleId,
              name: 'Missing or Remote Style',
              textStyleId: textStyleId,
              missing: true
            });
          }
        } catch (styleError) {
          // Silently handle style fetch errors
        }
      }
    } else if ('children' in node) {
      // Recursively process child nodes for groups, frames, etc.
      for (const childNode of node.children) {
        await processNode(childNode);
      }
    }
  }

  for (const node of selection) {
    await processNode(node);
  }

  return foundStyles;
}

/**
 * Traverses the selection and extracts variables bound to text nodes WITHOUT applied text styles.
 * This is important because we only want to replace variables on nodes that don't have
 * text styles applied, as text styles manage their own variable bindings.
 * @param selection - The currently selected nodes in Figma
 * @returns Array of variable information found in the selection
 */
async function extractBoundVariablesFromSelection(
  selection: readonly SceneNode[]
): Promise<SelectionVariableInfo[]> {
  const boundVariablesMap = new Map<string, SelectionVariableInfo>();
  const processedVariableIds = new Set<string>();

  async function processNode(node: SceneNode): Promise<void> {
    const isTextNodeWithoutStyle = node.type === 'TEXT' && !node.textStyleId;

    if (isTextNodeWithoutStyle) {
      const boundVariables = node.boundVariables;
      if (!boundVariables) return;

      for (const property of BINDABLE_TEXT_FIELD_PROPERTIES) {
        const variableAliases = boundVariables[property];
        if (!variableAliases) continue;

        for (const alias of variableAliases) {
          const isNewVariable = !processedVariableIds.has(alias.id);

          if (isNewVariable) {
            processedVariableIds.add(alias.id);

            try {
              const figmaVariable = await figma.variables.getVariableByIdAsync(alias.id);

              if (figmaVariable) {
                const collectionName = await getVariableCollectionName(
                  figmaVariable.variableCollectionId
                );

                boundVariablesMap.set(alias.id, {
                  id: figmaVariable.id,
                  name: figmaVariable.name,
                  collectionName,
                  resolvedType: figmaVariable.resolvedType,
                  properties: [property]
                });
              }
            } catch (variableError) {
              console.warn('Error fetching variable by alias id:', variableError);
            }
          }
        }
      }
    } else if ('children' in node) {
      for (const childNode of node.children) {
        await processNode(childNode);
      }
    }
  }

  for (const node of selection) {
    await processNode(node);
  }
  return Array.from(boundVariablesMap.values());
}

/**
 * Replaces text styles on selected text nodes based on the provided mapping.
 * @param styleIdMapping - Object mapping source style IDs to target style IDs
 * @returns Number of nodes that were updated
 */
async function replaceTextStyles(
  styleIdMapping: Record<string, string>
): Promise<number> {
  const selection = figma.currentPage.selection;
  let updatedNodeCount = 0;

  async function processNodeForStyleReplacement(node: SceneNode): Promise<void> {
    if (node.type === 'TEXT') {
      const currentStyleId = node.textStyleId;
      const hasValidStyleId = typeof currentStyleId === 'string';
      const hasReplacementMapping = hasValidStyleId && styleIdMapping[currentStyleId];

      if (hasReplacementMapping) {
        const targetStyleId = styleIdMapping[currentStyleId];

        try {
          await node.setTextStyleIdAsync(targetStyleId);
          updatedNodeCount++;
        } catch (styleSetError) {
          console.error("Failed to set text style:", styleSetError);
        }
      }
    } else if ('children' in node) {
      for (const childNode of node.children) {
        await processNodeForStyleReplacement(childNode);
      }
    }
  }

  for (const node of selection) {
    await processNodeForStyleReplacement(node);
  }

  return updatedNodeCount;
}

/**
 * Replaces bound variables on text nodes without styles based on the provided mapping.
 * Handles both single-alias and multi-alias (styled text segments) scenarios.
 * @param variableIdMapping - Object mapping source variable IDs to target variable IDs
 * @returns Number of nodes that were updated
 */
async function replaceBoundVariables(
  variableIdMapping: Record<string, string>
): Promise<number> {
  const selection = figma.currentPage.selection;
  let updatedNodeCount = 0;

  async function processNodeForVariableReplacement(node: SceneNode): Promise<void> {
    if (node.type === 'TEXT') {
      const hasNodeTextStyle = !node.textStyleId;
      const boundVariables = node.boundVariables;
      if (!hasNodeTextStyle || !boundVariables) return;

      let wasModified = false;

      for (const property of BINDABLE_TEXT_FIELD_PROPERTIES) {
        const variableAliases = boundVariables[property];
        if (!variableAliases) continue;

        try {
          const hasSingleAlias = variableAliases.length === 1;

          if (hasSingleAlias) {
            // Simple case: single variable bound to property
            const singleAlias = variableAliases[0];
            const targetVariableId = variableIdMapping[singleAlias.id];
            if (!targetVariableId) continue;

            const targetVariable = await figma.variables.getVariableByIdAsync(targetVariableId);
            if (!targetVariable) continue;

            node.setBoundVariable(property, targetVariable);
            wasModified = true;
          } else {
            // Complex case: multiple variables bound via styled text segments
            // This happens when different parts of text have different values
            await replaceVariablesInStyledSegments(
              node,
              property,
              variableAliases,
              variableIdMapping
            );
            wasModified = true;
          }
        } catch (replaceError) {
          console.error("Failed to replace variable:", replaceError);
        }
      }

      if (wasModified) updatedNodeCount++;
    } else if ('children' in node) {
      for (const childNode of node.children) {
        await processNodeForVariableReplacement(childNode);
      }
    }
  }

  for (const node of selection) {
    await processNodeForVariableReplacement(node);
  }

  return updatedNodeCount;
}

/**
 * Handles variable replacement for text nodes with multiple styled segments.
 * Each segment can have its own variable binding, so we need to identify
 * which segments use the source variable and replace them.
 * @param textNode - The text node to process
 * @param property - The property being replaced (e.g., 'fontSize')
 * @param variableAliases - Array of variable aliases bound to this property
 * @param variableIdMapping - Mapping from source to target variable IDs
 */
async function replaceVariablesInStyledSegments(
  textNode: TextNode,
  property: VariableBindableTextField,
  variableAliases: VariableAlias[],
  variableIdMapping: Record<string, string>
): Promise<void> {
  for (const alias of variableAliases) {
    const isVariableAlias = alias.type === 'VARIABLE_ALIAS';
    const hasMapping = variableIdMapping[alias.id];

    if (!isVariableAlias || !hasMapping) continue;

    const targetVariableId = variableIdMapping[alias.id];
    const targetVariable = await figma.variables.getVariableByIdAsync(targetVariableId);
    if (!targetVariable) continue;

    // Determine which segment property to check based on the bound property
    // fontFamily maps to fontName in StyledTextSegment
    const segmentPropertyKey = property === 'fontFamily' ? 'fontName' : property;
    const segmentProperties: (keyof Omit<StyledTextSegment, 'characters' | 'start' | 'end'>)[] = [
      segmentPropertyKey as keyof Omit<StyledTextSegment, 'characters' | 'start' | 'end'>,
      'boundVariables' // Add boundVariables to the list to check variable bindings inside segments
    ];

    const styledSegments = textNode.getStyledTextSegments(segmentProperties);

    // Get the source variable's values to identify matching segments
    const sourceVariable = await figma.variables.getVariableByIdAsync(alias.id);
    if (!sourceVariable || !sourceVariable.valuesByMode) continue;

    // Avoid use Object.values because it's not supported in Figma's environment and ES6 not yet supported
    const sourceVariableValues: unknown[] = Object.keys(sourceVariable.valuesByMode).map(key => sourceVariable.valuesByMode[key]);
    if (sourceVariableValues.length === 0) continue;

    // Find segments that match the source variable's values
    const segmentsToReplace = styledSegments.filter(segment => {
      // Check if segment has the bound variable directly
      if (segment.boundVariables && segment.boundVariables[property]?.id === alias.id) {
        return true;
      }

      // Check by comparing segment value with variable values
      if (property === 'fontFamily') {
        return sourceVariableValues.some(value => value === segment.fontName.family);
      } else {
        const segmentValue = segment[property as keyof typeof segment];
        return sourceVariableValues.some(value => value === segmentValue);
      }
    });

    // Apply the replacement to matching segments
    for (const segment of segmentsToReplace) {
      textNode.setRangeBoundVariable(segment.start, segment.end, property, targetVariable);
    }
  }
}

/**
 * Refreshes all data by fetching styles, variables, and selection information.
 * Sends the updated data to the UI.
 */
async function refreshAllData(): Promise<void> {
  const [availableStyles, availableVariables, selectionStyles, selectionVariables] =
    await Promise.all([
      fetchLocalTextStyles(),
      fetchLocalVariables(),
      extractTextStylesFromSelection(figma.currentPage.selection),
      extractBoundVariablesFromSelection(figma.currentPage.selection)
    ]);

  figma.ui.postMessage({
    type: 'update-data',
    availableStyles,
    availableVariables,
    selectionStyles,
    selectionVariables
  });
}

/**
 * Handles selection change events by updating only the selection-related data.
 */
async function handleSelectionChange(): Promise<void> {

  const [selectionStyles, selectionVariables] = await Promise.all([
    extractTextStylesFromSelection(figma.currentPage.selection),
    extractBoundVariablesFromSelection(figma.currentPage.selection)
  ]);

  figma.ui.postMessage({
    type: 'selection-change',
    selectionStyles,
    selectionVariables
  });
}

/**
 * Handles messages from the UI, including replacement commands and refresh requests.
 */
async function handleUIMessage(message: {
  type: string;
  styleMapping?: Record<string, string>;
  variableMapping?: Record<string, string>;
}): Promise<void> {
  if (message.type === 'replace-all') {
    let notificationText = "";

    // Reduce same id in 1 pair for style, variable mapping
    const uniqueStyleMapping: Record<string, string> = {};
    const uniqueVariableMapping: Record<string, string> = {};

    for (const sourceId in (message.styleMapping || {})) {
      const isNotSameTarget = sourceId !== message.styleMapping?.[sourceId];

      if (!!message.styleMapping?.[sourceId] && isNotSameTarget) {
        uniqueStyleMapping[sourceId] = message.styleMapping[sourceId];
      }
    }

    for (const sourceId in (message.variableMapping || {})) {
      const isNotSameTarget = sourceId !== message.variableMapping?.[sourceId];

      if (!!message.variableMapping?.[sourceId] && isNotSameTarget) {
        uniqueVariableMapping[sourceId] = message.variableMapping[sourceId];
      }
    }

    const hasStyleMappings = Object.keys(uniqueStyleMapping).length > 0;

    const hasVariableMappings = Object.keys(uniqueVariableMapping).length > 0;

    if (hasStyleMappings) {
      const stylesUpdatedCount = await replaceTextStyles(uniqueStyleMapping);
      notificationText += `Styles updated: ${stylesUpdatedCount}. `;
    }

    if (hasVariableMappings) {

      const variablesUpdatedCount = await replaceBoundVariables(uniqueVariableMapping);
      notificationText += `Variables updated: ${variablesUpdatedCount}.`;
    }

    if (notificationText) {
      figma.notify(notificationText);
    }

    if (hasStyleMappings || hasVariableMappings) {
      await refreshAllData();
    }
  } else if (message.type === 'refresh') {
    await refreshAllData();
  }
}

// --- Main Execution ---
async function initializePlugin(): Promise<void> {
  // Perform initial data fetch
  await refreshAllData();

  // Set up event listeners
  figma.on('selectionchange', handleSelectionChange);
  figma.ui.onmessage = handleUIMessage;
}

initializePlugin();
