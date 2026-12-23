/*
 * Preview page -> local styles and fonts -> Svelte root.
 * Mount only the controls for this entry point.
 */
import { mount } from "svelte";
import "katex/dist/katex.min.css";
import "./study.css";
import "./preview.css";
import Preview from "./Preview.svelte";

mount(Preview, { target: document.body });
