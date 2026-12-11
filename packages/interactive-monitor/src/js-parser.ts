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
		if (
			!isExportAssignment(statement) ||
			statement.isExportEquals ||
			!isObjectLiteralExpression(statement.expression)
		) {
			continue;
		}

		for (const property of statement.expression.properties) {
			if (!isPropertyAssignment(property)) {
				continue;
			}

			const { name, initializer } = property;
			if (
				(isIdentifier(name) || isStringLiteral(name)) &&
				name.text === 'path' &&
				isStringLiteral(initializer)
			) {
				return initializer.text;
			}
		}
	}

	return undefined;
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
