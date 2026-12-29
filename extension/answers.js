// Reads a model's answer into the format we asked for, as backend/structured.py does with the Pydantic models.
// tests/shared/answers.json tests both, down to the words that are sent back to the model.
import prompts from './prompts.json' with { type: 'json' };
import { firstChars, strip } from './text.js';

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const oneOf = values => {
  const names = values.map(value => `'${value}'`);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : names[0];
};

/** Models sometimes write a number as text. Returns it, or the reason why it is none. */
function readNumber(value, { minimum, maximum }) {
  const isText = typeof value === 'string';
  if (!isText && !['number', 'boolean'].includes(typeof value)) return { problem: 'Input should be a valid number' };
  const number = isText && !strip(value) ? NaN : Number(value);
  if (Number.isNaN(number)) return { problem: 'Input should be a valid number, unable to parse string as a number' };
  if (number < minimum) return { problem: `Input should be greater than or equal to ${minimum}` };
  if (number > maximum) return { problem: `Input should be less than or equal to ${maximum}` };
  return { number };
}

/**
 * format: analysis, review or image. answer: the object from ask(), or null if there was none in the reply.
 * Returns { value }, or { problem } with a short reason that can be sent back to the model. It never repeats the answer.
 * Unknown keys are left out, because another try costs money.
 */
export function readAnswer(format, answer) {
  if (!isObject(answer)) return { problem: 'The reply was not a complete JSON object.' };
  const { check } = prompts.formats[format];
  const problems = [];

  const read = (rule, value, path) => {
    const wrong = message => { problems.push(`${path.join('.')}: ${message}`); };
    const { type, title, enum: allowed, items, properties, ...limits } = rule.$ref ? check.$defs[rule.$ref.split('/').at(-1)] : rule;
    if (allowed) return allowed.includes(value) ? value : wrong(`Input should be ${oneOf(allowed)}`);
    if (type === 'string') return typeof value === 'string' ? value : wrong('Input should be a valid string');
    if (type === 'number') {
      const { number, problem } = readNumber(value, limits);
      return problem ? wrong(problem) : number;
    }
    if (type === 'array') {
      if (!Array.isArray(value)) return wrong('Input should be a valid list');
      return value.map((item, i) => read(items, item, [...path, i]));
    }
    if (!isObject(value)) return wrong(`Input should be a valid dictionary or instance of ${title}`);
    return Object.fromEntries(Object.entries(properties).map(([name, child]) => {
      const here = [...path, name];
      if (Object.hasOwn(value, name)) {
        // Some models number the claims, and ours get new IDs anyway.
        const isId = title === 'Claim' && name === 'claim_id';
        return [name, read(child, isId ? String(value[name]) : value[name], here)];
      }
      if (!('default' in child)) problems.push(`${here.join('.')}: Field required`);
      return [name, structuredClone(child.default)];
    }));
  };

  const value = read(check, answer, []);
  return problems.length ? { problem: firstChars(problems.slice(0, 5).join('; '), 600) } : { value };
}
