import yaml from 'js-yaml';
import type {
  ConfigParseResult,
  ConfigValidationError,
  FilterPluginType,
  PickerPluginType,
  PluginSpec,
  SchedulingPluginRef,
  SchedulingProfileConfig,
  ScorerPluginType,
  ShadowProfileConfig,
  SupportedPluginType,
  UtilizationMetric,
} from './types';

export const SCORER_TYPES = new Set<ScorerPluginType>([
  'prefix-cache-scorer',
  'queue-scorer',
  'kv-cache-utilization-scorer',
  'running-requests-scorer',
]);

export const FILTER_TYPES = new Set<FilterPluginType>(['utilization-filter']);

export const PICKER_TYPES = new Set<PickerPluginType>([
  'max-score-picker',
  'random-picker',
  'weighted-random-picker',
]);

export const ALL_PLUGIN_TYPES = new Set<SupportedPluginType>([
  ...SCORER_TYPES,
  ...FILTER_TYPES,
  ...PICKER_TYPES,
]);

const VALID_UTIL_METRICS = new Set<UtilizationMetric>([
  'kv-cache-utilization',
  'waiting-queue',
  'running-requests',
  'active-requests',
]);

export const DEFAULT_SCORER_WEIGHT = 1.0;
export const DEFAULT_PICKER_TYPE: PickerPluginType = 'max-score-picker';

export function isScorerType(t: string): t is ScorerPluginType {
  return SCORER_TYPES.has(t as ScorerPluginType);
}

export function isFilterType(t: string): t is FilterPluginType {
  return FILTER_TYPES.has(t as FilterPluginType);
}

export function isPickerType(t: string): t is PickerPluginType {
  return PICKER_TYPES.has(t as PickerPluginType);
}

/**
 * Parses and validates a real `llm-d.ai/v1` `EndpointPickerConfig` YAML document,
 * following `apix/config/v1/endpointpickerconfig_types.go`,
 * `pkg/epp/config/loader/validation.go`, and `pkg/epp/config/loader/defaults.go`
 * (including PR #5199 `shadowProfiles`).
 */
export function parseEndpointPickerConfig(yamlText: string): ConfigParseResult {
  const errors: ConfigValidationError[] = [];
  const warnings: string[] = [];

  let raw: unknown;
  try {
    raw = yaml.load(yamlText);
  } catch (err) {
    const yamlErr = err as { message?: string; mark?: { line?: number } };
    return {
      ok: false,
      errors: [
        {
          path: 'yaml',
          message: yamlErr.message ?? 'Invalid YAML syntax',
          line: yamlErr.mark?.line !== undefined ? yamlErr.mark.line + 1 : undefined,
        },
      ],
      warnings,
    };
  }

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false,
      errors: [{ path: '$', message: 'Root document must be a YAML mapping.' }],
      warnings,
    };
  }

  const doc = raw as Record<string, unknown>;

  // apiVersion & kind
  const apiVersion = typeof doc.apiVersion === 'string' ? doc.apiVersion.trim() : '';
  if (!apiVersion) {
    errors.push({ path: 'apiVersion', message: "Missing required 'apiVersion' (expected 'llm-d.ai/v1')." });
  } else if (apiVersion === 'inference.networking.x-k8s.io/v1alpha1') {
    warnings.push("Legacy apiVersion 'inference.networking.x-k8s.io/v1alpha1' accepted; current llm-d-router schema uses 'llm-d.ai/v1'.");
  } else if (apiVersion !== 'llm-d.ai/v1') {
    errors.push({
      path: 'apiVersion',
      message: `Unsupported apiVersion '${apiVersion}'. Expected 'llm-d.ai/v1'.`,
    });
  }

  const kind = typeof doc.kind === 'string' ? doc.kind.trim() : '';
  if (kind !== 'EndpointPickerConfig') {
    errors.push({
      path: 'kind',
      message: `Expected kind 'EndpointPickerConfig', got '${kind || '<empty>'}'.`,
    });
  }

  // Plugins
  const parsedPlugins: PluginSpec[] = [];
  const pluginsByName = new Map<string, PluginSpec>();

  if (!Array.isArray(doc.plugins) || doc.plugins.length === 0) {
    errors.push({ path: 'plugins', message: "'plugins' must be a non-empty list." });
  } else {
    doc.plugins.forEach((entry, idx) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        errors.push({ path: `plugins[${idx}]`, message: 'Plugin entry must be an object.' });
        return;
      }
      const p = entry as Record<string, unknown>;
      const type = typeof p.type === 'string' ? p.type.trim() : '';
      const name = typeof p.name === 'string' && p.name.trim() !== '' ? p.name.trim() : type;

      if (!type) {
        errors.push({ path: `plugins[${idx}].type`, message: "Plugin is missing required 'type'." });
        return;
      }
      if (!ALL_PLUGIN_TYPES.has(type as SupportedPluginType)) {
        errors.push({
          path: `plugins[${idx}].type`,
          message: `Unknown plugin type '${type}'. Supported: ${Array.from(ALL_PLUGIN_TYPES).join(', ')}.`,
        });
        return;
      }
      if (pluginsByName.has(name)) {
        errors.push({
          path: `plugins[${idx}].name`,
          message: `Duplicate plugin name '${name}'.`,
        });
        return;
      }

      const params =
        p.parameters && typeof p.parameters === 'object' && !Array.isArray(p.parameters)
          ? (p.parameters as Record<string, unknown>)
          : undefined;

      validatePluginParameters(type as SupportedPluginType, params, `plugins[${idx}].parameters`, errors);

      const spec: PluginSpec = {
        name,
        type: type as SupportedPluginType,
        parameters: params,
      };
      parsedPlugins.push(spec);
      pluginsByName.set(name, spec);
    });
  }

  // SchedulingProfiles
  const parsedPrimary: SchedulingProfileConfig[] = [];
  const primaryNames = new Set<string>();

  if (!Array.isArray(doc.schedulingProfiles) || doc.schedulingProfiles.length === 0) {
    errors.push({
      path: 'schedulingProfiles',
      message: "'schedulingProfiles' must contain at least one primary profile.",
    });
  } else {
    doc.schedulingProfiles.forEach((entry, idx) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        errors.push({
          path: `schedulingProfiles[${idx}]`,
          message: 'SchedulingProfile entry must be an object.',
        });
        return;
      }
      const sp = entry as Record<string, unknown>;
      const name = typeof sp.name === 'string' ? sp.name.trim() : '';
      if (!name) {
        errors.push({
          path: `schedulingProfiles[${idx}].name`,
          message: `schedulingProfiles[${idx}] is missing a name.`,
        });
      } else if (primaryNames.has(name)) {
        errors.push({
          path: `schedulingProfiles[${idx}].name`,
          message: `schedulingProfiles[${idx}] has duplicate name '${name}'.`,
        });
      } else {
        primaryNames.add(name);
      }

      const refs = parseProfilePluginRefs(
        sp.plugins,
        `schedulingProfiles[${name || idx}]`,
        pluginsByName,
        errors,
      );

      parsedPrimary.push({ name: name || `profile-${idx}`, plugins: refs });
    });
  }

  // ShadowProfiles (optional; matches llm-d/llm-d-router#5199 validation.go)
  const parsedShadow: ShadowProfileConfig[] = [];
  const shadowNames = new Set<string>();

  if (doc.shadowProfiles !== undefined && doc.shadowProfiles !== null) {
    if (!Array.isArray(doc.shadowProfiles)) {
      errors.push({ path: 'shadowProfiles', message: "'shadowProfiles' must be a list." });
    } else {
      doc.shadowProfiles.forEach((entry, idx) => {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          errors.push({
            path: `shadowProfiles[${idx}]`,
            message: 'ShadowProfile entry must be an object.',
          });
          return;
        }
        const sp = entry as Record<string, unknown>;
        const name = typeof sp.name === 'string' ? sp.name.trim() : '';
        if (!name) {
          errors.push({
            path: `shadowProfiles[${idx}].name`,
            message: `shadowProfiles[${idx}] is missing a name.`,
          });
        } else if (shadowNames.has(name)) {
          errors.push({
            path: `shadowProfiles[${idx}].name`,
            message: `shadowProfiles[${idx}] has duplicate name '${name}'.`,
          });
        } else if (primaryNames.has(name)) {
          errors.push({
            path: `shadowProfiles[${idx}].name`,
            message: `shadowProfiles[${idx}] name '${name}' conflicts with a primary scheduling profile.`,
          });
        } else {
          shadowNames.add(name);
        }

        const targetProfile =
          typeof sp.targetProfile === 'string' ? sp.targetProfile.trim() : '';
        if (!targetProfile) {
          errors.push({
            path: `shadowProfiles[${name || idx}].targetProfile`,
            message: `shadowProfiles[${name || idx}] is missing a 'targetProfile'.`,
          });
        } else if (!primaryNames.has(targetProfile)) {
          errors.push({
            path: `shadowProfiles[${name || idx}].targetProfile`,
            message: `shadowProfiles[${name || idx}] references undefined targetProfile '${targetProfile}'.`,
          });
        }

        let sampleRate = 0;
        if (sp.sampleRate !== undefined && sp.sampleRate !== null) {
          if (typeof sp.sampleRate !== 'number' || !Number.isFinite(sp.sampleRate)) {
            errors.push({
              path: `shadowProfiles[${name || idx}].sampleRate`,
              message: `shadowProfiles[${name || idx}].sampleRate must be a finite number in [0.0, 1.0].`,
            });
          } else if (sp.sampleRate < 0 || sp.sampleRate > 1) {
            errors.push({
              path: `shadowProfiles[${name || idx}].sampleRate`,
              message: `shadowProfiles[${name || idx}].sampleRate must be in [0.0, 1.0], got ${sp.sampleRate}.`,
            });
          } else {
            sampleRate = sp.sampleRate;
          }
        }

        const headerTrigger =
          typeof sp.headerTrigger === 'string' && sp.headerTrigger.trim() !== ''
            ? sp.headerTrigger.trim()
            : undefined;

        const refs = parseProfilePluginRefs(
          sp.plugins,
          `shadowProfiles[${name || idx}]`,
          pluginsByName,
          errors,
        );

        parsedShadow.push({
          name: name || `shadow-${idx}`,
          targetProfile,
          sampleRate,
          headerTrigger,
          plugins: refs,
        });
      });
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors, warnings };
  }

  // Apply defaults matching pkg/epp/config/loader/defaults.go:
  // - default scorer weight = 1.0
  // - default picker = max-score-picker if omitted from a profile
  const ensureDefaultPicker = () => {
    const existing = parsedPlugins.find((p) => p.type === DEFAULT_PICKER_TYPE);
    if (existing) return existing.name;
    const defaultName = DEFAULT_PICKER_TYPE;
    const spec: PluginSpec = { name: defaultName, type: DEFAULT_PICKER_TYPE };
    parsedPlugins.push(spec);
    pluginsByName.set(defaultName, spec);
    return defaultName;
  };

  const applyProfileDefaults = (plugins: SchedulingPluginRef[]) => {
    let hasPicker = false;
    for (const ref of plugins) {
      const spec = pluginsByName.get(ref.pluginRef);
      if (!spec) continue;
      if (isScorerType(spec.type) && ref.weight === undefined) {
        ref.weight = DEFAULT_SCORER_WEIGHT;
      }
      if (isPickerType(spec.type)) {
        hasPicker = true;
      }
    }
    if (!hasPicker) {
      plugins.push({ pluginRef: ensureDefaultPicker() });
    }
  };

  for (const profile of parsedPrimary) {
    applyProfileDefaults(profile.plugins);
  }
  for (const shadow of parsedShadow) {
    applyProfileDefaults(shadow.plugins);
  }

  return {
    ok: true,
    config: {
      apiVersion,
      kind: 'EndpointPickerConfig',
      plugins: parsedPlugins,
      schedulingProfiles: parsedPrimary,
      shadowProfiles: parsedShadow,
    },
    errors: [],
    warnings,
  };
}

function validatePluginParameters(
  type: SupportedPluginType,
  params: Record<string, unknown> | undefined,
  path: string,
  errors: ConfigValidationError[],
) {
  if (!params) {
    if (type === 'utilization-filter') {
      errors.push({
        path,
        message: "utilization-filter requires 'parameters.conditions' with at least one condition.",
      });
    }
    return;
  }

  if (type === 'prefix-cache-scorer') {
    if (params.matchLengthWeight !== undefined) {
      const w = params.matchLengthWeight;
      if (typeof w !== 'number' || !Number.isFinite(w) || w < 0 || w > 1) {
        errors.push({
          path: `${path}.matchLengthWeight`,
          message: `matchLengthWeight must be between 0.0 and 1.0, got ${String(w)}.`,
        });
      }
    }
    if (params.matchLengthScaleTokens !== undefined) {
      const s = params.matchLengthScaleTokens;
      if (typeof s !== 'number' || !Number.isFinite(s) || s <= 0) {
        errors.push({
          path: `${path}.matchLengthScaleTokens`,
          message: `matchLengthScaleTokens must be greater than 0, got ${String(s)}.`,
        });
      }
    }
  }

  if (type === 'utilization-filter') {
    if (!Array.isArray(params.conditions) || params.conditions.length === 0) {
      errors.push({
        path: `${path}.conditions`,
        message: 'utilization-filter requires at least one condition.',
      });
      return;
    }
    params.conditions.forEach((cond, idx) => {
      if (!cond || typeof cond !== 'object' || Array.isArray(cond)) {
        errors.push({
          path: `${path}.conditions[${idx}]`,
          message: 'Condition must be an object with metric and maxValue.',
        });
        return;
      }
      const c = cond as Record<string, unknown>;
      const metric = typeof c.metric === 'string' ? c.metric : '';
      if (!VALID_UTIL_METRICS.has(metric as UtilizationMetric)) {
        errors.push({
          path: `${path}.conditions[${idx}].metric`,
          message: `metric must be one of ${Array.from(VALID_UTIL_METRICS).join(', ')}, got '${metric}'.`,
        });
      }
      if (typeof c.maxValue !== 'number' || !Number.isFinite(c.maxValue) || c.maxValue < 0) {
        errors.push({
          path: `${path}.conditions[${idx}].maxValue`,
          message: `maxValue for '${metric}' must be a non-negative number.`,
        });
      } else if (metric === 'kv-cache-utilization' && c.maxValue > 1) {
        errors.push({
          path: `${path}.conditions[${idx}].maxValue`,
          message: `maxValue for 'kv-cache-utilization' is a fraction in [0, 1], got ${c.maxValue}.`,
        });
      }
    });
  }
}

function parseProfilePluginRefs(
  rawPlugins: unknown,
  profilePath: string,
  pluginsByName: Map<string, PluginSpec>,
  errors: ConfigValidationError[],
): SchedulingPluginRef[] {
  const refs: SchedulingPluginRef[] = [];
  if (!Array.isArray(rawPlugins) || rawPlugins.length === 0) {
    errors.push({
      path: `${profilePath}.plugins`,
      message: `${profilePath} must specify at least one plugin.`,
    });
    return refs;
  }

  let pickerCount = 0;
  rawPlugins.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      errors.push({
        path: `${profilePath}.plugins[${idx}]`,
        message: 'Plugin reference entry must be an object.',
      });
      return;
    }
    const p = entry as Record<string, unknown>;
    const pluginRef = typeof p.pluginRef === 'string' ? p.pluginRef.trim() : '';
    if (!pluginRef) {
      errors.push({
        path: `${profilePath}.plugins[${idx}].pluginRef`,
        message: `${profilePath}.plugins[${idx}] is missing a 'pluginRef'.`,
      });
      return;
    }
    const spec = pluginsByName.get(pluginRef);
    if (!spec) {
      errors.push({
        path: `${profilePath}.plugins[${idx}].pluginRef`,
        message: `${profilePath} references undefined plugin '${pluginRef}'.`,
      });
      return;
    }

    let weight: number | undefined;
    if (p.weight !== undefined && p.weight !== null) {
      if (typeof p.weight !== 'number' || !Number.isFinite(p.weight) || p.weight < 0) {
        errors.push({
          path: `${profilePath}.plugins[${idx}].weight`,
          message: `Weight for '${pluginRef}' must be a non-negative number.`,
        });
      } else {
        weight = p.weight;
      }
    }

    if (isPickerType(spec.type)) {
      pickerCount++;
      if (pickerCount > 1) {
        errors.push({
          path: `${profilePath}.plugins[${idx}].pluginRef`,
          message: `${profilePath} cannot register more than one picker plugin ('${pluginRef}').`,
        });
      }
    }

    refs.push({ pluginRef, weight });
  });

  return refs;
}
