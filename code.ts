// This file holds the main code for plugins. Code in this file has access to
// the *figma document* via the figma global object.
// You can access browser APIs in the <script> tag inside "ui.html" which has a
// full browser environment (See https://www.figma.com/plugin-docs/how-plugins-run).

// Show the UI with a fixed size
figma.showUI(__html__, { width: 700, height: 400, themeColors: true });

async function main() {
  // Function to get all local text styles
  async function getAvailableStyles() {
    try {
      const styles = await figma.getLocalTextStylesAsync();
      return styles.map(style => ({
        id: style.id,
        name: style.name,
        fontName: style.fontName
      }));
    } catch (error) {
      console.error('Error fetching local text styles:', error);
      return [];
    }
  }

  // Function to get all local variables (FLOAT and STRING)
  async function getAvailableVariables() {
    try {
      const variables = await figma.variables.getLocalVariablesAsync();
      const filtered = variables.filter(v => v.resolvedType === 'FLOAT' || v.resolvedType === 'STRING');

      const result = await Promise.all(filtered.map(async v => {
        let collectionName = "";
        try {
          const collection = await figma.variables.getVariableCollectionByIdAsync(v.variableCollectionId);
          if (collection) collectionName = collection.name;
        } catch (e) {
          console.warn("Could not fetch collection for variable", v.id);
        }
        return {
          id: v.id,
          name: v.name,
          resolvedType: v.resolvedType,
          collectionName
        };
      }));
      return result;
    } catch (error) {
      console.error('Error fetching local variables:', error);
      return [];
    }
  }

  // Function to traverse selection and find text nodes styles
  async function getStylesInSelection(selection: readonly SceneNode[]) {
    const textNodes: { id: string; name: string; textStyleId: string; missing: boolean }[] = [];
    const processedStyleIds = new Set<string>();

    async function processNode(node: SceneNode) {
      if (node.type === 'TEXT') {
        const textStyleId = node.textStyleId;

        // Skip mixed styles
        if (textStyleId === figma.mixed) return;

        if (textStyleId && typeof textStyleId === 'string') {
          if (!processedStyleIds.has(textStyleId)) {
            processedStyleIds.add(textStyleId);
            try {
              const style = await figma.getStyleByIdAsync(textStyleId);
              if (style && style.type === 'TEXT') {
                textNodes.push({
                  id: style.id,
                  name: style.name,
                  textStyleId: style.id,
                  missing: false
                });
              } else {
                textNodes.push({
                  id: textStyleId,
                  name: 'Missing or Remote Style',
                  textStyleId: textStyleId,
                  missing: true
                });
              }
            } catch (e) {
              // Ignore error if style not found
            }
          }
        }
      } else if ('children' in node) {
        for (const child of node.children) {
          await processNode(child);
        }
      }
    }

    await Promise.all(selection.map(node => processNode(node)));
    return textNodes;
  }

  // Function to traverse selection and find used variables in Text Nodes without Styles
  async function getVariablesInSelection(selection: readonly SceneNode[]) {
    const boundVarsMap = new Map<string, { id: string, name: string, collectionName: string, resolvedType: string, properties: string[] }>();
    const processedVarIds = new Set<string>();

    const propertiesToCheck: VariableBindableTextField[] = [
      'fontFamily',
      'fontSize',
      'fontWeight',
      'lineHeight',
      'letterSpacing',
      'paragraphSpacing',
      'paragraphIndent'
    ];

    async function processNode(node: SceneNode) {
      const isValidTextNodeWithoutApplyTextStyle = node.type === 'TEXT' && !node.textStyleId

      if (isValidTextNodeWithoutApplyTextStyle) {
        const bound = node.boundVariables;
        if (!bound) return;

        for (const prop of propertiesToCheck) {
          const alias = bound[prop];

          if (!alias) continue;
          for (const singleAlias of alias) {
            const isNotProcessedAlias = !processedVarIds.has(singleAlias.id);
            if (isNotProcessedAlias) {
              processedVarIds.add(singleAlias.id);
              try {
                const figmaVariableOfAlias = await figma.variables.getVariableByIdAsync(singleAlias.id);
                // console.log('figmaVariableOfAlias', figmaVariableOfAlias, singleAlias);
                if (figmaVariableOfAlias) {
                  let collectionName = "";
                  try {
                    const col = await figma.variables.getVariableCollectionByIdAsync(figmaVariableOfAlias.variableCollectionId);
                    if (col) collectionName = col.name;
                  } catch (e) { }

                  boundVarsMap.set(singleAlias.id, {
                    id: figmaVariableOfAlias.id,
                    name: figmaVariableOfAlias.name,
                    collectionName,
                    resolvedType: figmaVariableOfAlias.resolvedType,
                    properties: [prop]
                  });
                }
              } catch (error) {
                console.warn('Get variable by alias id error', error);
              }
            }
          }

        }
      } else if ('children' in node) {
        for (const child of node.children) {
          await processNode(child);
        }
      }

    }

    await Promise.all(selection.map(node => processNode(node)));
    return Array.from(boundVarsMap.values());
  }

  async function replaceStyles(mapping: { [key: string]: string }) {
    const selection = figma.currentPage.selection;
    let count = 0;

    async function processNodeReplacement(node: SceneNode) {
      if (node.type === 'TEXT') {
        const currentStyleId = node.textStyleId;
        if (typeof currentStyleId === 'string' && mapping[currentStyleId]) {
          const targetStyleId = mapping[currentStyleId];
          if (targetStyleId) {
            try {
              await node.setTextStyleIdAsync(targetStyleId);
              count++;
            } catch (e) {
              console.error("Failed to set style", e);
            }
          }
        }
      } else if ('children' in node) {
        for (const child of node.children) {
          await processNodeReplacement(child);
        }
      }
    }

    await Promise.all(selection.map(node => processNodeReplacement(node)));
    return count;
  }

  async function replaceVariables(mapping: { [key: string]: string }) {

    const selection = figma.currentPage.selection;
    let count = 0;

    const propertiesToCheck: VariableBindableTextField[] = [
      'fontFamily',
      'fontSize',
      'fontWeight',
      'lineHeight',
      'letterSpacing',
      'paragraphSpacing',
      'paragraphIndent'
    ];

    async function processNodeReplacement(node: SceneNode) {
      if (node.type === 'TEXT') {
        if (!node.textStyleId) {
          const bound = node.boundVariables;
          if (bound) {
            let modified = false;
            for (const prop of propertiesToCheck) {
              const alias = bound[prop];
              if (!alias) continue;

              try {
                // if bound variable is only one alias, replace it
                if (alias.length === 1) {
                  const singleAlias = alias[0];
                  const targetVariable = await figma.variables.getVariableByIdAsync(mapping[singleAlias.id]);
                  if (!targetVariable) continue;
                  node.setBoundVariable(prop, targetVariable);
                  modified = true;
                } else {
                  for (const singleAlias of alias) {
                    if (singleAlias.type === 'VARIABLE_ALIAS' && mapping[singleAlias.id]) {
                      const targetId = mapping[singleAlias.id];
                      const targetVariable = await figma.variables.getVariableByIdAsync(targetId);
                      if (!targetVariable) continue;
                      const propertiesForStyledTextSegment: (keyof Omit<StyledTextSegment, 'characters' | 'start' | 'end'>)[] = [];
                      if (prop === 'fontFamily') {
                        propertiesForStyledTextSegment.push('fontName');
                      } else {
                        propertiesForStyledTextSegment.push(prop);
                      }
                      // get segments of text to replace
                      const segments = node.getStyledTextSegments(propertiesForStyledTextSegment);
                      const singleAliasVariable = await figma.variables.getVariableByIdAsync(singleAlias.id);
                      const singleAliasValues = singleAliasVariable?.valuesByMode;
                      const isValidSingleAlias = !!singleAliasVariable && !!singleAliasValues && Object.keys(singleAliasValues).length > 0;
                      if (!isValidSingleAlias) continue;

                      const singleAliasValuesArray: unknown[] = [];
                      for (const key of Object.keys(singleAliasValues)) {
                        singleAliasValuesArray.push(singleAliasValues[key]);
                      }
                      const shouldReplaceSegment = segments.filter(segment => {

                        // check if segment has bound variable
                        if (!!segment.boundVariables) {
                          return segment.boundVariables[prop]?.id === singleAlias.id
                        }

                        // check without bound variable, compare by value of segment vs value of single alias
                        if (prop === 'fontFamily') {
                          return !!singleAliasValuesArray.some(value => value === segment.fontName.family);
                        } else {
                          return !!singleAliasValuesArray.some(value => value === segment[prop]);
                        }
                      });
                      if (shouldReplaceSegment.length > 0) {
                        for (const segment of shouldReplaceSegment) {
                          node.setRangeBoundVariable(segment.start, segment.end, prop, targetVariable);
                        }
                      }
                    }
                  }
                  modified = true;
                }

              } catch (error) {
                console.error("Failed to replace variable", error);
              }

            }
            if (modified) count++;
          }
        }
      } else if ('children' in node) {
        for (const child of node.children) {
          await processNodeReplacement(child);
        }
      }
    }

    await Promise.all(selection.map(node => processNodeReplacement(node)));
    return count;
  }

  // --- Main Execution Flow ---

  async function refreshData() {
    const [styles, vars, selStyles, selVars] = await Promise.all([
      getAvailableStyles(),
      getAvailableVariables(),
      getStylesInSelection(figma.currentPage.selection),
      getVariablesInSelection(figma.currentPage.selection)
    ]);

    figma.ui.postMessage({
      type: 'update-data',
      availableStyles: styles,
      availableVariables: vars,
      selectionStyles: selStyles,
      selectionVariables: selVars
    });
  }

  // Initial
  await refreshData();

  // Listeners
  figma.on('selectionchange', async () => {
    // Only fetch selection data on change
    const selStyles = await getStylesInSelection(figma.currentPage.selection);
    const selVars = await getVariablesInSelection(figma.currentPage.selection);

    figma.ui.postMessage({
      type: 'selection-change',
      selectionStyles: selStyles,
      selectionVariables: selVars
    });
  });

  figma.ui.onmessage = async (msg) => {
    if (msg.type === 'replace-all') {
      let msgText = "";
      if (msg.styleMapping && Object.keys(msg.styleMapping).length > 0) {
        const replaceCount = await replaceStyles(msg.styleMapping);
        msgText += `Styles updated: ${replaceCount}. `;
      }
      if (msg.variableMapping && Object.keys(msg.variableMapping).length > 0) {
        const replaceCount = await replaceVariables(msg.variableMapping);
        msgText += `Variables updated: ${replaceCount}.`;
      }
      if (msgText) figma.notify(msgText);

      // Refresh after update
      await refreshData();
    } else if (msg.type === 'refresh') {
      await refreshData();
    }
  };
}

main();
