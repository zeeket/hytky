import {
  DocumentPlusIcon,
  DocumentTextIcon,
  FolderPlusIcon,
} from '@heroicons/react/24/outline';
import type { Thread } from '@prisma/client';
import { format } from 'date-fns';
import type { NextPage } from 'next';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useSession } from 'next-auth/react';
import { useRef, useState } from 'react';
import superjson from 'superjson';

import { AccountDropdown } from '~/components/AccountDropdown';
import {
  CreatePostBox,
  type CreatePostBoxHandle,
} from '~/components/CreatePostBox';
import { ForumPathBar } from '~/components/ForumPathBar';
import { ForumPostContent } from '~/components/ForumPostContent';
import { ForumRow } from '~/components/ForumRow';
import { SearchBox } from '~/components/SearchBox';
import { ThreadMenu } from '~/components/ThreadMenu';
import type {
  CategoryWithChildren,
  PostWithAuthor,
  ThreadWithPostsAndAuthors,
} from '~/server/api/types';
import { prisma } from '~/server/db';
import { api } from '~/utils/api';
import { formatPostQuote } from '~/utils/forumQuote';

import { CreateCategoryModal } from '../../components/CreateCategoryModal';
import { CreateThreadModal } from '../../components/CreateThreadModal';

type ForumProps = {
  initialCategoryId: number;
  categoriesInPath: string;
  thread: string | null | undefined;
};

const Forum: NextPage<ForumProps> = (props: ForumProps) => {
  const propsObj: CategoryWithChildren[] = superjson.parse(
    props.categoriesInPath
  );
  const threadObj: ThreadWithPostsAndAuthors | undefined = props.thread
    ? superjson.parse(props.thread)
    : undefined;
  const router = useRouter();
  const { data: session } = useSession();

  const [showCreateCategoryModal, setShowCreateCategoryModal] = useState(false);
  const [showCreateThreadModal, setShowCreateThreadModal] = useState(false);
  const createPostBoxRef = useRef<CreatePostBoxHandle>(null);

  const handleQuotePost = (post: PostWithAuthor) => {
    createPostBoxRef.current?.insertQuote(
      formatPostQuote(post.author.name, post.content)
    );
  };

  // Derive state directly from props - no need for local state since URL is source of truth
  const currentCategoryId = props.initialCategoryId;
  const currentThreadId = threadObj?.id;

  const deleteThreadMutation = api.thread.deleteThread.useMutation({
    onSuccess: async () => {
      // Navigate back to parent category
      const parentPath = propsObj
        .slice(1)
        .map((cat) => cat.name)
        .join('/');
      await router.push(parentPath ? `/forum/${parentPath}` : '/forum');
    },
  });

  const moveThreadMutation = api.thread.moveThread.useMutation({
    onSuccess: async (movedThread) => {
      // Navigate to the thread in its new location
      // We need to build the path to the new category
      const targetCategory = allCategoriesWithChildren.find(
        (cat) => cat.id === movedThread.categoryId
      );
      if (targetCategory && threadObj) {
        // Build path by traversing up the category tree
        const pathParts: string[] = [];
        let currentCat: CategoryWithChildren | undefined = targetCategory;
        while (currentCat && currentCat.parentCategoryId !== null) {
          pathParts.unshift(currentCat.name);
          currentCat = allCategoriesWithChildren.find(
            (cat) => cat.id === currentCat?.parentCategoryId
          );
        }
        const newPath = `/forum/${pathParts.join('/')}/${threadObj.name}`;
        await router.push(newPath);
      }
    },
  });

  const handleDeleteThread = () => {
    if (currentThreadId && confirm('Haluatko varmasti poistaa tämän langan?')) {
      deleteThreadMutation.mutate({ threadId: currentThreadId });
    }
  };

  const handleMoveThread = (targetCategoryId: number) => {
    if (currentThreadId) {
      moveThreadMutation.mutate({
        threadId: currentThreadId,
        targetCategoryId,
      });
    }
  };

  const isThreadAuthor = threadObj && session?.user.id === threadObj.authorId;
  const isInArchive = propsObj.some((cat) => cat.isArchive === true);

  const allCategoriesWithChildrenQuery = api.category.getAllCategories.useQuery(
    undefined,
    {
      refetchOnMount: true,
      refetchOnWindowFocus: false,
    }
  );
  const allCategoriesWithChildren: CategoryWithChildren[] =
    allCategoriesWithChildrenQuery.data ?? [];

  const childrenOfCurrentCategory = allCategoriesWithChildren.filter(
    (category: CategoryWithChildren) =>
      category.parentCategoryId === currentCategoryId
  );

  const threadsOfCurrentCategoryQuery =
    api.thread.getThreadsByCategoryId.useQuery(
      {
        categoryId: currentCategoryId,
      },
      {
        refetchOnMount: true,
        refetchOnWindowFocus: false,
      }
    );
  const threadsOfCurrentCategory = threadsOfCurrentCategoryQuery.data ?? [];

  const rowsOfCurrentCategory = [
    ...childrenOfCurrentCategory,
    ...threadsOfCurrentCategory,
  ];

  return (
    <>
      <main className="flex min-h-screen w-full flex-col bg-gradient-to-b from-[#000000] to-[#15162c]">
        <div className="relative flex flex-col items-center px-4 pt-6 pb-2">
          <Link href="/forum">
            <h1 className="forum-title cursor-pointer pb-2 text-5xl font-extrabold">
              Foorumi
            </h1>
          </Link>
          <SearchBox />
          <div className="absolute top-6 right-4">
            <AccountDropdown />
          </div>
        </div>

        <div className="flex flex-1 flex-col items-center pt-4">
          {allCategoriesWithChildrenQuery.isLoading ||
          !allCategoriesWithChildrenQuery.data ||
          threadsOfCurrentCategoryQuery.isLoading ||
          !threadsOfCurrentCategoryQuery.data ? (
            <p className="text-white">Ladataan...</p>
          ) : (
            <div className="mx-auto flex w-full max-w-2xl min-w-0 flex-col space-y-6">
              <ForumPathBar
                router={router}
                categoriesInPath={propsObj}
                threadName={threadObj?.name}
              />
              <ul className="flex min-w-0 flex-col">
                {currentThreadId && (
                  <div>
                    <div className="flex items-center justify-between px-2 pb-8">
                      <div className="flex items-center">
                        <h2 className="flex items-center gap-2 text-xl text-white">
                          <DocumentTextIcon className="h-5 w-5 shrink-0" />
                          {threadObj.name}
                        </h2>
                        {isThreadAuthor && (
                          <ThreadMenu
                            threadId={currentThreadId}
                            currentCategoryId={currentCategoryId}
                            categories={allCategoriesWithChildren}
                            onDelete={handleDeleteThread}
                            onMove={handleMoveThread}
                            isDeleting={deleteThreadMutation.isPending}
                            isMoving={moveThreadMutation.isPending}
                          />
                        )}
                      </div>
                    </div>
                    <ol className="flex w-full max-w-2xl min-w-0 flex-col gap-3">
                      {threadObj.posts.map((post: PostWithAuthor) => (
                        <li
                          key={post.id}
                          className="min-w-0 rounded border border-gray-600 p-4"
                        >
                          <div className="mb-2 flex items-center justify-between gap-2">
                            <div className="flex items-baseline gap-2">
                              <span className="text-xs font-medium text-gray-400">
                                {post.author.name}
                              </span>
                              <span className="text-xs text-gray-500">
                                {format(
                                  new Date(post.createdAt),
                                  'd.M.yyyy HH:mm'
                                )}
                              </span>
                            </div>
                            {!isInArchive && (
                              <button
                                type="button"
                                className="cursor-pointer rounded px-2 py-0.5 text-xs text-gray-400 transition hover:bg-white/10 hover:text-white"
                                aria-label={`Lainaa viestiä kirjoittajalta ${post.author.name ?? 'Tuntematon'}`}
                                onClick={() => handleQuotePost(post)}
                              >
                                Lainaa
                              </button>
                            )}
                          </div>
                          <ForumPostContent content={post.content} />
                        </li>
                      ))}
                    </ol>
                  </div>
                )}

                {!currentThreadId &&
                  rowsOfCurrentCategory.map(
                    (row: CategoryWithChildren | Thread) => (
                      <li key={row.id} className="text-white">
                        <ForumRow content={row} router={router} />
                      </li>
                    )
                  )}
              </ul>
            </div>
          )}
          {currentThreadId
            ? !isInArchive && (
                <CreatePostBox
                  ref={createPostBoxRef}
                  threadId={currentThreadId}
                  router={router}
                />
              )
            : !isInArchive && (
                <div className="flex h-60 flex-col items-center justify-center gap-3">
                  <button
                    className="flex cursor-pointer items-center gap-2 rounded-md bg-gray-200 px-6 py-3 transition duration-300 ease-in-out hover:bg-gray-300"
                    type="button"
                    onClick={() => setShowCreateThreadModal(true)}
                  >
                    <DocumentPlusIcon className="h-5 w-5 shrink-0" />
                    Luo uusi lanka
                  </button>
                  <CreateThreadModal
                    showCreateThreadModal={showCreateThreadModal}
                    setShowCreateThreadModal={setShowCreateThreadModal}
                    parentCategory={currentCategoryId}
                  />
                  <button
                    className="flex cursor-pointer items-center gap-2 rounded-md bg-purple-600 px-6 py-3 text-purple-100 transition duration-300 ease-in-out hover:bg-purple-700"
                    type="button"
                    onClick={() => setShowCreateCategoryModal(true)}
                  >
                    <FolderPlusIcon className="h-5 w-5 shrink-0" />
                    Luo uusi kategoria
                  </button>
                  <CreateCategoryModal
                    showCreateCategoryModal={showCreateCategoryModal}
                    setShowCreateCategoryModal={setShowCreateCategoryModal}
                    parentCategory={currentCategoryId}
                  />
                </div>
              )}
        </div>
      </main>
    </>
  );
};

//return null if the category doesn't exist, otherwise return the category
const categoryPathExists = async (
  path: string[]
): Promise<{
  categories: CategoryWithChildren[];
  threadWithPosts: ThreadWithPostsAndAuthors | null;
} | null> => {
  const rootCategory = await getRootCategory();
  if (!rootCategory) {
    return null;
  }
  const categories: CategoryWithChildren[] = [rootCategory];

  let currentParentId: number | null = rootCategory.id;

  // Traverse the path hierarchically, finding each category as a child of the previous one
  for (let i = 0; i < path.length; i++) {
    const segmentName = path[i];

    // Try to find this segment as a category
    const category: CategoryWithChildren | null =
      await prisma.category.findFirst({
        where: {
          name: segmentName,
          parentCategoryId: currentParentId,
        },
        include: {
          childCategories: true,
        },
      });

    if (category) {
      // Found the category, add it to the path and continue
      categories.push(category);
      currentParentId = category.id;
    } else {
      // Not found as a category, check if it's the last segment and could be a thread
      if (i === path.length - 1) {
        // Try to find it as a thread in the current category
        const threadWithPosts = await prisma.thread.findFirst({
          where: {
            name: segmentName,
            categoryId: currentParentId,
          },
          include: {
            posts: {
              include: {
                author: {
                  select: {
                    name: true,
                  },
                },
              },
            },
          },
        });

        if (threadWithPosts) {
          // Found as a thread
          return { categories: categories, threadWithPosts: threadWithPosts };
        }
      }

      // Path segment not found as category or thread
      return null;
    }
  }

  // All segments were categories, no thread
  return { categories: categories, threadWithPosts: null };
};

const getRootCategory = async (): Promise<CategoryWithChildren | null> => {
  const rootCategory = await prisma.category.findFirst({
    where: {
      parentCategoryId: null,
    },
    include: {
      childCategories: true,
    },
  });
  return rootCategory;
};

export const getServerSideProps = async ({
  query,
}: {
  query: { slug?: string[] };
}) => {
  if (query.slug) {
    // going to a category or thread

    if (query.slug.length > 6) {
      return { notFound: true };
    }

    const objsFromSlug = await categoryPathExists(query.slug);
    const categoriesInPath = objsFromSlug?.categories;

    if (!objsFromSlug || !categoriesInPath) {
      return { notFound: true };
    }

    return {
      props: {
        initialCategoryId:
          categoriesInPath[categoriesInPath.length - 1]?.id ?? 1,
        categoriesInPath: superjson.stringify(categoriesInPath),
        thread: objsFromSlug.threadWithPosts
          ? superjson.stringify(objsFromSlug.threadWithPosts)
          : null,
      },
    };
  } else {
    // going to the root category
    // Fetch the actual root category from the database instead of hardcoding id: 1
    const rootCategory = await getRootCategory();
    if (!rootCategory) {
      return { notFound: true };
    }
    const categoriesInPath = [rootCategory] as CategoryWithChildren[];
    return {
      props: {
        initialCategoryId: rootCategory.id,
        categoriesInPath: superjson.stringify(categoriesInPath),
        thread: null,
      },
    };
  }
};

export default Forum;
