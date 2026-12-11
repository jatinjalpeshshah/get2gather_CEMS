'use client';

import { useState, useEffect } from 'react';
import api from '@/lib/api';
// Local helper moved to PostItem or we can export it if needed, but PostItem now handles its own image urls. 
// We still need getMediaUrl for Lightbox here unless we move lightbox to PostItem? 
// No, Lightbox is global page overlay. Let's keep a copy or export it.
// For simplicity, defining simple version here for Lightbox.
const getMediaUrl = (path: string | null | undefined) => {
    if (!path) return '';
    if (path.includes('localhost:8000') || path.includes('127.0.0.1:8000')) {
        path = path.replace('http://localhost:8000', '').replace('http://127.0.0.1:8000', '');
    }
    if (path.startsWith('http') || path.startsWith('https') || path.startsWith('data:')) return path;
    const cleanPath = path.startsWith('/') ? path : `/${path}`;
    const apiUrl = process.env.NEXT_PUBLIC_API_URL || '';
    if (apiUrl) {
        const baseUrl = apiUrl.endsWith('/api') ? apiUrl.slice(0, -4) : apiUrl;
        return `${baseUrl}${cleanPath}`;
    }
    return cleanPath;
};

import MotionWrapper, { StaggerContainer } from '@/components/MotionWrapper';
import { motion, AnimatePresence } from 'framer-motion';
import Loader from '@/components/Loader';
import { Plus, X, Image as ImageIcon, ArrowLeft, ArrowRight } from 'lucide-react';
import PostItem from './PostItem';
import { Post, Comment } from './types';

// formatTimeAgo removed (logic is in PostItem)

export default function FeedPage() {
    const [posts, setPosts] = useState<Post[]>([]);
    const [loading, setLoading] = useState(true);
    
    // Create Post State
    const [showCreateDialog, setShowCreateDialog] = useState(false);
    const [createContent, setCreateContent] = useState('');
    const [createLoading, setCreateLoading] = useState(false);
    
    // Taggable State
    const [taggableEvents, setTaggableEvents] = useState<{id: number, title: string}[]>([]);
    const [taggableUsers, setTaggableUsers] = useState<{id: number, name: string}[]>([]);
    const [selectedEvents, setSelectedEvents] = useState<number[]>([]);
    const [selectedUsers, setSelectedUsers] = useState<number[]>([]);
    const [mediaUrls, setMediaUrls] = useState<string[]>([]);
    const [uploading, setUploading] = useState(false);

    // Comment State
    const [activePostId, setActivePostId] = useState<number | null>(null);
    const [commentContent, setCommentContent] = useState('');
    const [replyingTo, setReplyingTo] = useState<number | null>(null); // parent_id
    
    // Image Preview State (Lightbox)
    const [selectedImage, setSelectedImage] = useState<string | null>(null);
    const [currentLightboxImages, setCurrentLightboxImages] = useState<string[]>([]);

    const openLightbox = (url: string, allUrls: string[]) => {
        setSelectedImage(getMediaUrl(url));
        setCurrentLightboxImages(allUrls);
    };

    const navigateLightbox = (direction: number) => {
        if (!selectedImage || currentLightboxImages.length === 0) return;
        
        // Find current index based on resolved URL
        const currentIndex = currentLightboxImages.findIndex(url => getMediaUrl(url) === selectedImage);
        if (currentIndex === -1) return;

        let newIndex = currentIndex + direction;
        if (newIndex >= currentLightboxImages.length) newIndex = 0;
        if (newIndex < 0) newIndex = currentLightboxImages.length - 1;

        setSelectedImage(getMediaUrl(currentLightboxImages[newIndex]));
    };

    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if (!selectedImage) return;
            if (e.key === 'ArrowRight') navigateLightbox(1);
            if (e.key === 'ArrowLeft') navigateLightbox(-1);
            if (e.key === 'Escape') setSelectedImage(null);
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [selectedImage, currentLightboxImages]);

    const fetchPosts = async () => {
        try {
            const res = await api.get('/feed/');
            if (Array.isArray(res.data)) {
                // Organize comments into threads
                const processedPosts = res.data.map((post: Post) => ({
                    ...post,
                    comments: organizeComments(post.comments || [])
                }));
                setPosts(processedPosts);
                try {
                    sessionStorage.setItem('student_feed_cache', JSON.stringify(processedPosts));
                } catch {}
            }
        } catch (err) {
            console.error(err);
        } finally {
            setLoading(false);
        }
    };

    const fetchTaggables = async () => {
        try {
            const [eventsRes, usersRes] = await Promise.all([
                api.get('/feed/taggable/events'),
                api.get('/feed/taggable/users')
            ]);
            setTaggableEvents(eventsRes.data || []);
            setTaggableUsers(usersRes.data || []);
        } catch (err) {
            console.error("Failed to fetch taggables", err);
        }
    };

    useEffect(() => {
        if (showCreateDialog) {
            fetchTaggables();
        }
    }, [showCreateDialog]);

    const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        if (!e.target.files || e.target.files.length === 0) return;
        if (mediaUrls.length >= 5) {
            alert("Max 5 images allowed");
            return;
        }

        const file = e.target.files[0];
        const formData = new FormData();
        formData.append('file', file);

        setUploading(true);
        try {
            const token = localStorage.getItem('token');
            const res = await fetch('/api/media/upload', {
                method: 'POST',
                headers: {
                    'Authorization': token ? `Bearer ${token}` : '',
                },
                body: formData,
            });

            if (!res.ok) {
                const errorData = await res.json().catch(() => ({}));
                throw new Error(errorData.detail || 'Upload failed');
            }

            const data = await res.json();
            setMediaUrls(prev => [...prev, data.url]);
        } catch (err: any) {
            console.error("Upload failed", err);
            alert(err.message || "Failed to upload image");
        } finally {
            setUploading(false);
        }
    };

    const organizeComments = (comments: Comment[]) => {
        const commentMap = new Map<number, Comment>();
        const roots: Comment[] = [];

        // First pass: create map
        comments.forEach(c => {
            commentMap.set(c.id, { ...c, replies: [] });
        });

        // Second pass: link parents
        comments.forEach(c => {
            if (c.parent_id && commentMap.has(c.parent_id)) {
                // Reply Context: Set the name of the user being replied to
                const parent = commentMap.get(c.parent_id)!;
                const child = commentMap.get(c.id)!;
                child.replyToName = parent.user_name;
                
                parent.replies!.push(child);
            } else {
                roots.push(commentMap.get(c.id)!);
            }
        });
        return roots;
    };

    useEffect(() => {
        try {
            const cached = sessionStorage.getItem('student_feed_cache');
            if (cached) {
                const parsed = JSON.parse(cached);
                if (Array.isArray(parsed)) {
                    setPosts(parsed);
                    setLoading(false);
                }
            }
        } catch {}
        fetchPosts();
    }, []);

    const handleCreatePost = async () => {
        if (!createContent.trim() && mediaUrls.length === 0) return;
        setCreateLoading(true);
        try {
            const postData = {
                content: createContent,
                media_urls: mediaUrls,
                tagged_users: selectedUsers,
                tagged_events: selectedEvents
            };

            const res = await api.post('/feed/', postData);
            setCreateContent('');
            setMediaUrls([]);
            setSelectedEvents([]);
            setSelectedUsers([]);
            setShowCreateDialog(false);
            
            if (res.data) {
                // Optimization: Prepend new post immediately
                // The backend ensures the response matches the Post interface
                setPosts(prev => [res.data, ...prev]);
            } else {
                fetchPosts();
            }
        } catch (err) {
            console.error("Failed to post", err);
        } finally {
            setCreateLoading(false);
        }
    };

    const handleLike = async (postId: number) => {
        setPosts(prev => prev.map(p => {
            if (p.id === postId) {
                return {
                    ...p,
                    is_liked: !p.is_liked,
                    likes_count: p.is_liked ? p.likes_count - 1 : p.likes_count + 1
                };
            }
            return p;
        }));

        try {
            await api.post(`/feed/${postId}/like`);
        } catch (err) {
            console.error("Failed to like", err);
            fetchPosts();
        }
    };

    // State for individual comment interactions
    const [replyInputVisible, setReplyInputVisible] = useState<number | null>(null);
    const [expandedComments, setExpandedComments] = useState<number[]>([]);
    
    const toggleReplies = (commentId: number) => {
        setExpandedComments(prev => 
            prev.includes(commentId) ? prev.filter(id => id !== commentId) : [...prev, commentId]
        );
    };

    const submitReply = async (postId: number, parentId: number, content: string) => {
        if (!content.trim()) return;
        try {
            const res = await api.post(`/feed/${postId}/comment`, { content, parent_id: parentId });
            // Re-fetch to update tree correctly
            fetchPosts();
            setReplyInputVisible(null);
            // Ensure parent is expanded so we see the new reply
            if (!expandedComments.includes(parentId)) {
                setExpandedComments(prev => [...prev, parentId]);
            }
        } catch (err) {
            console.error("Failed to reply", err);
        }
    };

    // Helper for Time Ago within Comments (Keeping logic consistent)
    const formatTimeAgo = (dateString: string) => { 
        // Simple duplicate of PostItem logic for consistency in comments
        const date = new Date(dateString);
        const now = new Date();
        const diffInSeconds = Math.floor((now.getTime() - date.getTime()) / 1000);
        if (diffInSeconds >= 86400) return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
        if (diffInSeconds < 60) return 'Just now';
        const diffInMinutes = Math.floor(diffInSeconds / 60);
        if (diffInMinutes < 60) return `${diffInMinutes}m ago`;
        const diffInHours = Math.floor(diffInMinutes / 60);
        return `${diffInHours}h ago`;
    };

    const CommentItem = ({ comment, postId, depth = 0 }: { comment: Comment, postId: number, depth?: number }) => {
        const [localReplyContent, setLocalReplyContent] = useState('');
        const hasReplies = comment.replies && comment.replies.length > 0;
        const isExpanded = expandedComments.includes(comment.id);
        const isReplying = replyInputVisible === comment.id;

        return (
            <div className={`mt-3 ${depth > 0 ? 'ml-6 pl-3 border-l-2 border-white/10' : ''}`}>
                <div className="bg-white/5 rounded-xl p-3 text-sm hover:bg-white/10 transition-colors">
                    <div className="flex justify-between items-start mb-1">
                        <span className="font-bold text-white flex gap-2 items-center">
                            {comment.user_name}
                            {comment.replyToName && (
                                <span className="text-xs text-neutral-400 font-normal">replied to {comment.replyToName}</span>
                            )}
                        </span>
                        <span className="text-[10px] text-neutral-500">{formatTimeAgo(comment.created_at)}</span>
                    </div>
                    <p className="text-gray-300 mb-2">{comment.content}</p>
                    
                    <div className="flex items-center gap-4">
                        {depth < 3 && (
                            <button 
                                onClick={() => setReplyInputVisible(isReplying ? null : comment.id)} 
                                className="text-xs text-[#00F0FF] hover:underline flex items-center gap-1 font-medium"
                            >
                                {isReplying ? 'Cancel' : 'Reply'}
                            </button>
                        )}
                        
                        {hasReplies && (
                            <button 
                                onClick={() => toggleReplies(comment.id)} 
                                className="text-xs text-neutral-400 hover:text-white flex items-center gap-1"
                            >
                                {isExpanded ? 'Hide Replies' : `View ${comment.replies!.length} Replies`}
                            </button>
                        )}
                    </div>
                </div>

                {/* Inline Reply Input */}
                {isReplying && (
                    <div className="mt-2 ml-2 flex gap-2 animate-in fade-in slide-in-from-top-2">
                        <input
                            type="text"
                            value={localReplyContent}
                            onChange={(e) => setLocalReplyContent(e.target.value)}
                            placeholder={`Reply to ${comment.user_name}...`}
                            className="flex-1 bg-neutral-800 rounded-lg px-3 py-2 text-xs text-white outline-none focus:ring-1 focus:ring-[#00F0FF]"
                            onKeyDown={(e) => e.key === 'Enter' && submitReply(postId, comment.id, localReplyContent)}
                            autoFocus
                        />
                        <button 
                            onClick={() => submitReply(postId, comment.id, localReplyContent)}
                            className="text-[#00F0FF] text-xs font-bold px-2 hover:bg-[#00F0FF]/10 rounded"
                        >
                            Send
                        </button>
                    </div>
                )}

                {/* Nested Replies */}
                {hasReplies && isExpanded && (
                    <div className="animate-in fade-in slide-in-from-top-2">
                        {comment.replies!.map(reply => (
                            <CommentItem key={reply.id} comment={reply} postId={postId} depth={depth + 1} />
                        ))}
                    </div>
                )}
            </div>
        );
    };

    const handleComment = async (postId: number) => {
        if (!commentContent.trim()) return;
        try {
            await api.post(`/feed/${postId}/comment`, { content: commentContent }); // Root comment
            fetchPosts();
            setCommentContent('');
        } catch (err) {
            console.error("Failed to comment", err);
        }
    };

    if (loading) return (
        <div className="min-h-screen flex flex-col items-center justify-center gap-4">
            <Loader />
            <p className="text-neutral-500 animate-pulse">Loading feed...</p>
        </div>
    );

    return (
        <MotionWrapper className="max-w-2xl mx-auto px-4 pb-24 relative">
            <header className="mb-8 pt-6">
                <h1 className="text-4xl font-bold bg-gradient-to-r from-[#00F0FF] to-[#00FF94] bg-clip-text text-transparent mb-2">Campus Feed</h1>
                <p className="text-neutral-400">See what's happening around you.</p>
            </header>

            {/* Posts Feed using PostItem */}
            <StaggerContainer className="space-y-6">
                {posts.map((post, index) => (
                    <PostItem 
                        key={`${post.id}-${index}`} 
                        post={post}
                        activePostId={activePostId}
                        onToggleComments={(id) => {
                            setActivePostId(activePostId === id ? null : id);
                            setReplyingTo(null);
                        }}
                        onLike={handleLike}
                        onOpenLightbox={openLightbox}
                    >
                         {/* Injected Comments Section to keep logic in page */}
                        <div className="space-y-4">
                            {/* Root Comment Input */}
                            <div className="bg-neutral-800/50 rounded-2xl p-4 border border-white/5 mb-4">
                                <div className="flex gap-3">
                                    <input
                                        type="text"
                                        value={commentContent}
                                        onChange={(e) => setCommentContent(e.target.value)}
                                        placeholder="Write a comment..."
                                        className="flex-1 bg-transparent border-none outline-none text-white placeholder-neutral-500"
                                        onKeyDown={(e) => e.key === 'Enter' && handleComment(post.id)}
                                    />
                                    <button 
                                        onClick={() => handleComment(post.id)}
                                        className="bg-[#00F0FF] text-black px-4 py-1.5 rounded-lg font-bold text-sm hover:shadow-[0_0_10px_rgba(0,240,255,0.3)] transition-all"
                                    >
                                        Send
                                    </button>
                                </div>
                            </div>

                            {/* Comments List */}
                            <div className="space-y-4 max-h-[60vh] overflow-y-auto pr-2 scrollbar-thin scrollbar-thumb-white/20 scrollbar-track-transparent">
                                {post.comments && post.comments.length > 0 ? (
                                    post.comments.map((comment) => (
                                        <CommentItem key={comment.id} comment={comment} postId={post.id} />
                                    ))
                                ) : (
                                    null
                                )}
                            </div>
                        </div>
                    </PostItem>
                ))}
            </StaggerContainer>
            
            {/* FAB */}
             <motion.button
                whileHover={{ scale: 1.1, rotate: 90 }}
                whileTap={{ scale: 0.9 }}
                onClick={() => setShowCreateDialog(true)}
                className="fixed bottom-8 right-8 w-16 h-16 bg-gradient-to-r from-[#00F0FF] to-[#00FF94] rounded-full flex items-center justify-center text-black shadow-[0_0_30px_rgba(0,240,255,0.3)] z-50 hover:shadow-[0_0_50px_rgba(0,255,148,0.5)] transition-all"
            >
                <Plus className="w-8 h-8 font-bold" />
            </motion.button>
            
            {/* Create Post Dialog Overlay */}
            <AnimatePresence>
                {showCreateDialog && (
                    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
                        <motion.div 
                            initial={{ opacity: 0 }} 
                            animate={{ opacity: 1 }} 
                            exit={{ opacity: 0 }}
                            onClick={() => setShowCreateDialog(false)}
                            className="absolute inset-0 bg-black/80 backdrop-blur-sm" 
                        />
                        <motion.div 
                            initial={{ scale: 0.9, opacity: 0, y: 20 }}
                            animate={{ scale: 1, opacity: 1, y: 0 }}
                            exit={{ scale: 0.9, opacity: 0, y: 20 }}
                            className="relative bg-[#111] border border-white/10 w-full max-w-lg rounded-3xl p-6 shadow-2xl overflow-hidden"
                        >
                            <div className="flex justify-between items-center mb-6">
                                <h2 className="text-2xl font-bold text-white">New Post</h2>
                                <button onClick={() => setShowCreateDialog(false)} className="text-neutral-400 hover:text-white transition-colors">
                                    <X className="w-6 h-6" />
                                </button>
                            </div>

                            <textarea
                                value={createContent}
                                onChange={(e) => setCreateContent(e.target.value)}
                                placeholder="What's happening?"
                                className="w-full bg-white/5 rounded-xl p-4 text-white placeholder-neutral-500 resize-none outline-none min-h-[100px] mb-4 focus:ring-1 focus:ring-[#00F0FF] transition-all text-lg"
                            />

                            {/* Previews */}
                            {mediaUrls.length > 0 && (
                                <div className="flex gap-2 mb-4 overflow-x-auto pb-2">
                                    {mediaUrls.map((url, i) => (
                                        <div key={i} className="relative w-20 h-20 flex-shrink-0">
                                            <img src={url} alt="upload" className="w-full h-full object-cover rounded-lg border border-white/20" />
                                            <button 
                                                onClick={() => setMediaUrls(prev => prev.filter((_, idx) => idx !== i))}
                                                className="absolute -top-2 -right-2 bg-red-500 text-white rounded-full p-1"
                                            >
                                                <X className="w-3 h-3" />
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            )}

                            {/* Tag Selectors */}
                            <div className="flex flex-col gap-2 mb-4">
                                {taggableEvents.length > 0 && (
                                    <select 
                                        className="bg-neutral-800 text-white text-sm p-2 rounded-lg outline-none"
                                        onChange={(e) => {
                                            const id = parseInt(e.target.value);
                                            if (id && !selectedEvents.includes(id)) setSelectedEvents(prev => [...prev, id]);
                                        }}
                                        value=""
                                    >
                                        <option value="">Tag Event (Attended/Volunteered)</option>
                                        {taggableEvents.map(e => <option key={e.id} value={e.id}>{e.title}</option>)}
                                    </select>
                                )}
                                
                                {taggableUsers.length > 0 && (
                                    <select 
                                        className="bg-neutral-800 text-white text-sm p-2 rounded-lg outline-none"
                                        onChange={(e) => {
                                            const id = parseInt(e.target.value);
                                            if (id && !selectedUsers.includes(id)) setSelectedUsers(prev => [...prev, id]);
                                        }}
                                        value=""
                                    >
                                        <option value="">Tag Friend</option>
                                        {taggableUsers.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
                                    </select>
                                )}
                            </div>

                            {/* Selected Tags */}
                            <div className="flex flex-wrap gap-2 mb-4">
                                {selectedEvents.map(id => (
                                    <span key={id} className="bg-[#00FF94]/20 text-[#00FF94] text-xs px-2 py-1 rounded-full flex items-center gap-1">
                                        #{taggableEvents.find(e => e.id === id)?.title}
                                        <button onClick={() => setSelectedEvents(prev => prev.filter(eid => eid !== id))}><X className="w-3 h-3" /></button>
                                    </span>
                                ))}
                                {selectedUsers.map(id => (
                                    <span key={id} className="bg-purple-500/20 text-purple-400 text-xs px-2 py-1 rounded-full flex items-center gap-1">
                                        @{taggableUsers.find(u => u.id === id)?.name}
                                        <button onClick={() => setSelectedUsers(prev => prev.filter(uid => uid !== id))}><X className="w-3 h-3" /></button>
                                    </span>
                                ))}
                            </div>

                            <div className="flex items-center justify-between">
                                <div className="flex gap-2">
                                    <label className="p-2 rounded-full hover:bg-white/10 text-neutral-400 hover:text-[#00F0FF] transition-colors cursor-pointer" title="Add Image">
                                        <ImageIcon className="w-6 h-6" />
                                        <input type="file" hidden accept="image/*" onChange={handleImageUpload} disabled={uploading} />
                                    </label>
                                </div>
                                <button
                                    onClick={handleCreatePost}
                                    disabled={createLoading || uploading || (!createContent.trim() && mediaUrls.length === 0)}
                                    className={`px-8 py-3 rounded-xl font-bold transition-all ${
                                        (!createLoading && !uploading && (createContent.trim() || mediaUrls.length > 0))
                                            ? 'bg-gradient-to-r from-[#00F0FF] to-[#00FF94] text-black hover:scale-105 shadow-lg shadow-[#00F0FF]/25'
                                            : 'bg-neutral-800 text-neutral-500 cursor-not-allowed'
                                    }`}
                                >
                                    {uploading ? 'Uploading...' : createLoading ? 'Posting...' : 'Post'}
                                </button>
                            </div>
                        </motion.div>
                    </div>
                )}
            </AnimatePresence>

            {/* Lightbox */}
            <AnimatePresence>
                {selectedImage && (
                    <motion.div 
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="fixed inset-0 z-[100] bg-black/95 flex items-center justify-center p-4"
                        onClick={() => setSelectedImage(null)}
                    >
                        <button 
                            className="absolute top-4 right-4 text-white p-2 rounded-full hover:bg-white/20 z-10"
                            onClick={() => setSelectedImage(null)}
                        >
                            <X className="w-8 h-8" />
                        </button>

                        <div 
                            className="relative w-full max-w-5xl flex items-center justify-center" 
                            onClick={(e) => e.stopPropagation()}
                        >
                            {/* Previous Button */}
                            {currentLightboxImages.length > 1 && (
                                <button
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        navigateLightbox(-1);
                                    }}
                                    className="absolute left-2 md:-left-12 p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors"
                                >
                                    <ArrowLeft className="w-8 h-8" />
                                </button>
                            )}

                            <motion.img 
                                key={selectedImage}
                                initial={{ opacity: 0, x: 20 }}
                                animate={{ opacity: 1, x: 0 }}
                                src={selectedImage} 
                                alt="Full View" 
                                className="max-w-full max-h-[90vh] object-contain rounded-lg shadow-2xl"
                            />

                            {/* Next Button */}
                            {currentLightboxImages.length > 1 && (
                                <button
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        navigateLightbox(1);
                                    }}
                                    className="absolute right-2 md:-right-12 p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors"
                                >
                                    <ArrowRight className="w-8 h-8" />
                                </button>
                            )}
                        </div>
                        
                        {/* Thumbnails / Indicators */}
                        {currentLightboxImages.length > 1 && (
                            <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex gap-2">
                                {currentLightboxImages.map((url, i) => (
                                    <button
                                        key={i}
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            setSelectedImage(getMediaUrl(url));
                                        }}
                                        className={`w-2 h-2 rounded-full transition-all ${
                                            getMediaUrl(url) === selectedImage ? 'bg-white w-4' : 'bg-white/30 hover:bg-white/50'
                                        }`}
                                    />
                                ))}
                            </div>
                        )}
                    </motion.div>
                )}
            </AnimatePresence>
        </MotionWrapper>
    );
}
