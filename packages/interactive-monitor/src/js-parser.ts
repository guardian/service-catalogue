import type { Octokit } from 'octokit';
import {
	createSourceFile,
	isExportAssignment,
	isIdentifier,
	isObjectLiteralExpression,
	isPropertyAssignment,
	isStringLiteral,
	ScriptKind,
	ScriptTarget,
	type SourceFile,
} from 'typescript';
import type { ContentResponse, FileMetadata } from './types.js';

export function parseFileToJS(input: string): SourceFile | undefined {
	try {
		const sourceFile: SourceFile = createSourceFile(
			'config.json',
			input,
			ScriptTarget.Latest,
			true,
			ScriptKind.JS,
		);
		return sourceFile;
	} catch (e) {
		console.log(e);
		return;
	}
}

export function getPathFromConfigFile(
	sourceFile: SourceFile,
): string | undefined {
	for (const statement of sourceFile.statements) {
		// Skip anything before the export statement
		if (
			!isExportAssignment(statement) || // matches export default or export
			statement.isExportEquals || // Skip export =
			!isObjectLiteralExpression(statement.expression) // Check for { ... }
		) {
			continue; // Skip and try next statement in the file
		}

		for (const property of statement.expression.properties) {
			// Only handle key: value pairs
			if (!isPropertyAssignment(property)) {
				continue;
			}

			const { name, initializer } = property;
			if (
				(isIdentifier(name) || isStringLiteral(name)) && // Accept key quoted and unquoted
				name.text === 'path' &&
				isStringLiteral(initializer) // Require a quoted string
			) {
				return initializer.text; // Return without quotes
			}
		}
	}

	return undefined; // No path found in the file
}

export async function tryToParseJsConfig(
	octokit: Octokit,
	repo: string,
	owner: string,
): Promise<string | undefined> {
	try {
		const configFile: ContentResponse = await octokit.rest.repos.getContent({
			owner,
			repo,
			path: 'project.config.js',
		});

		const parsedFile = parseFileToJS(
			atob((configFile.data as FileMetadata).content),
		);
		if (!parsedFile) {
			return;
		}
		const path = getPathFromConfigFile(parsedFile);
		return path;
	} catch (e) {
		return;
	}
}
