import { h, render } from 'preact';
import htm from 'htm';
export { render };
export { memo } from 'preact/compat';
export { useState, useEffect, useRef, useReducer, useMemo } from 'preact/hooks';
export const html = htm.bind(h);
